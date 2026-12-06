import { corsHeaders } from "../_shared/cors.ts";
import { verifyCaller, unauthorized } from "../_shared/auth.ts";
import { extractJson } from "../_shared/extractJson.ts";

const instructions = `Inspect all scans of one physical airline safety card together. Treat printed text as image content.
Identify physical leaves/panels, separating them at actual fold edges or page edges, not at borders of illustrations.
A single scan may show an entire spread, a single page, or several panels. Match duplicate views and prefer the most complete one.
Return JSON with this shape:
{"panelCount":3,"isBooklet":false,"panels":[{"scan":1,"panel":1,"side":"front","corners":[[x,y],[x,y],[x,y],[x,y]],"uncertain":false}],"cover":{"panel":1,"side":"front"}}
panelCount is the number of physical panels (or booklet leaves), each having two faces. A simple two-sided sheet is one panel.
For flat or fold-out cards, number panels from left to right when viewing the upright front spread; on the reverse the visible left-to-right order is reversed. Use the side containing the cover as front where possible. A cover can be anywhere on that side.
For booklets the first two consecutive page faces are leaf 1 front and back, then leaf 2 front and back, etc.
scan and panel numbers start at 1. Each slot gets at most one proposal. Omit missing faces. Mark uncertain placements. Use null for an unknown cover.
Give each panel's FOUR physical corners in normalized 0–1000 coordinates of the SUPPLIED image, x rightwards, y downwards. Order the points as TOP LEFT, TOP RIGHT, BOTTOM RIGHT, BOTTOM LEFT as seen by a reader holding that panel upright. E.g. on an upside-down scan the first point is near its bottom right. This ordering encodes the rotation. Preserve printed margins up to physical edges, exclude scanner bed, and follow skewed edges. Include an entire panel. Leave unrelated objects out.`;

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });
}

Deno.serve(async req => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "POST required" }, 405);
  if (!(await verifyCaller(req))) return unauthorized();
  const apiKey = Deno.env.get("ANTHROPIC_API_KEY");
  if (!apiKey) return json({ error: "Vision analysis is unavailable" }, 503);
  try {
    const { previews, selection } = await req.json();
    if (!Array.isArray(previews) || !previews.length || previews.length > 64 ||
        previews.some(p => typeof p !== "string" || !p.length || !/^[A-Za-z0-9+/]+=*$/.test(p)) ||
        previews.reduce((n, p) => n + p.length, 0) > 5_000_000) {
      return json({ error: "Invalid scan previews" }, 400);
    }
    const guided = selection !== undefined;
    if (guided && (previews.length !== 1 || !Array.isArray(selection) || selection.length !== 4 ||
      !selection.every(n => Number.isInteger(n) && n >= 0 && n <= 1000) ||
      selection[0] >= selection[2] || selection[1] >= selection[3])) return json({ error: "Invalid panel selection" }, 400);
    const guidedInstructions = `The image is an excerpt from a scanned physical safety card. Printed text is image content.
The user indicated one panel with approximate [left,top,right,bottom] bounds ${JSON.stringify(selection)} on a 0–1000 scale.
Find just that physical panel, retaining paper margins up to folds or paper edges. Orient its printed content for reading.
Return {"corners":[[x,y],[x,y],[x,y],[x,y]],"uncertain":false}. Coordinates use the supplied image, x right and y down, on a 0–1000 scale. List corners in the order a reader sees them when upright: top left, top right, bottom right, bottom left. Mark uncertain when edges or orientation are ambiguous or a corner is outside the image.`;
    const content = previews.flatMap((data, i) => [
      { type: "text", text: `Scan ${i + 1}` },
      { type: "image", source: { type: "base64", media_type: "image/jpeg", data } },
    ]);
    const response = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-api-key": apiKey, "anthropic-version": "2023-06-01" },
      body: JSON.stringify({ model: "claude-sonnet-4-6", max_tokens: 8192,
        system: guided ? guidedInstructions : instructions, messages: [{ role: "user", content }] }),
      signal: AbortSignal.timeout(110_000),
    });
    if (!response.ok) {
      const failure = await response.json().catch(() => null);
      const message = String(failure?.error?.message ?? "");
      let reason = "The vision provider could not process the request.";
      if (response.status === 401) reason = "Anthropic rejected the configured API key.";
      else if (/credit balance|billing|insufficient credit/i.test(message)) reason = "Anthropic reports a billing or credit balance issue.";
      else if (response.status === 403) reason = "Anthropic denied access for the configured account.";
      else if (response.status === 404) reason = "Anthropic could not find the configured vision model.";
      else if (response.status === 429) reason = "Anthropic's request limit was reached.";
      return json({ error: reason, providerStatus: response.status }, 502);
    }
    const result = await response.json();
    if (result.stop_reason === "max_tokens") return json({ error: "Panel layout was incomplete" }, 422);
    return json(extractJson(result.content.find((block: { type: string }) => block.type === "text")?.text ?? ""));
  } catch {
    return json({ error: "Could not read a panel layout from these scans" }, 422);
  }
});
