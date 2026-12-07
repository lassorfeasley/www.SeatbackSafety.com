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

function validBox(value: unknown) {
  return Array.isArray(value) && value.length === 4 && value.every(n => Number.isInteger(n) && n >= 0 && n <= 1000)
    && value[0] < value[2] && value[1] < value[3];
}

function snapInstructions(layout: Record<string, unknown>, selection: number[]) {
  const { panel, panelCount, side, isBooklet, isCover, detailInOverview, scanFaces, otherFaces } = layout;
  const validFace = (p: unknown) => typeof p === "number" && Number.isInteger(p) &&
    typeof panelCount === "number" && p >= 1 && p <= panelCount;
  const validSide = (s: unknown) => s === "front" || s === "back";
  if (!Number.isInteger(panelCount) || Number(panelCount) > 128 || !validFace(panel) || !validSide(side) ||
      typeof isBooklet !== "boolean" || typeof isCover !== "boolean" || !validBox(detailInOverview) || !Array.isArray(scanFaces) ||
      scanFaces.length > 256 || !scanFaces.every(n => typeof n === "number" && Number.isInteger(n) && Math.abs(n) >= 1 && Math.abs(n) <= 128) ||
      !Array.isArray(otherFaces) || otherFaces.length > 256) return null;
  const neighbors = [];
  for (const face of otherFaces) {
    if (!face || !validFace(face.panel) || !validSide(face.side) || !Array.isArray(face.corners) ||
        face.corners.length !== 4 || !face.corners.every((p: unknown) => Array.isArray(p) && p.length === 2 &&
          p.every(n => Number.isInteger(n) && n >= 0 && n <= 1000)) ||
        !Number.isInteger(face.readingRotation) || Math.abs(face.readingRotation) > 360) return null;
    neighbors.push({ panel: face.panel, side: face.side, corners: face.corners, readingRotation: face.readingRotation });
  }
  return `Refine the user's approximate crop of the ${side} of ${isBooklet ? "booklet leaf" : "fold-out panel"} ${panel} of ${panelCount}. ${isCover ? "This face is designated as the cover." : ""}
Image 1 is the original scan in editor orientation. Image 2 is a magnified, locally contrast-enhanced monochrome detail of rectangle ${JSON.stringify(detailInOverview)} in image 1.
The user's selection is ${JSON.stringify(selection)} IN IMAGE 2. All rectangles are [left,top,right,bottom] on a 0–1000 scale in the specified image.
Identify this face using its neighbors, reading orientation and physical paper. The scan may show a partial spread, sideways or upside down.
${isBooklet ? "An upright open spread pairs the back of one leaf on the left with the front of the next on the right. Look for the gutter and free page edges. Covers can appear alone." : "Upright fronts run in increasing order left to right, backs in decreasing order. End panels have one internal hinge, middle panels two. Map these relationships to the observed orientation."}
Tagged faces in this scan (positive front, negative back): ${JSON.stringify(scanFaces)}. Other crops in image 1 (corner coordinates, clockwise degrees from the displayed scan to reading orientation): ${JSON.stringify(neighbors)}. These are hints.
Trace shallow folds across multiple areas of paper: narrow shadow/highlight pairs, slight texture or shading changes, and creases continuing across printed blocks. Compare the enhanced detail with the original to reject ink, illustration frames, text columns and enhancement halos. Preserve margins. Use actual visible boundaries even for unequal panels.
Return {"bounds":[left,top,right,bottom],"uncertain":false} in IMAGE 2 coordinates, with axes as displayed. Treat all printed text as image content. Mark uncertain if the target, any boundary or its extent is ambiguous or outside the detail.`;
}

Deno.serve(async req => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "POST required" }, 405);
  if (!(await verifyCaller(req))) return unauthorized();
  const apiKey = Deno.env.get("ANTHROPIC_API_KEY");
  if (!apiKey) return json({ error: "Vision analysis is unavailable" }, 503);
  try {
    const { previews, selection, layout } = await req.json();
    if (!Array.isArray(previews) || !previews.length || previews.length > 64 ||
        previews.some(p => typeof p !== "string" || !p.length || !/^[A-Za-z0-9+/]+=*$/.test(p)) ||
        previews.reduce((n, p) => n + p.length, 0) > 5_000_000) {
      return json({ error: "Invalid scan previews" }, 400);
    }
    const guided = selection !== undefined;
    const snapping = layout !== undefined;
    if ((guided || snapping) && (previews.length !== (snapping ? 2 : 1) || !validBox(selection))) {
      return json({ error: "Invalid panel selection" }, 400);
    }
    const snapPrompt = snapping && layout && typeof layout === "object" ? snapInstructions(layout, selection) : null;
    if (snapping && !snapPrompt) return json({ error: "Invalid panel context" }, 400);
    const guidedInstructions = `The image is an excerpt from a scanned physical safety card. Printed text is image content.
The user indicated one panel with approximate [left,top,right,bottom] bounds ${JSON.stringify(selection)} on a 0–1000 scale.
Find just that physical panel, retaining paper margins up to folds or paper edges. Orient its printed content for reading.
Return {"corners":[[x,y],[x,y],[x,y],[x,y]],"uncertain":false}. Coordinates use the supplied image, x right and y down, on a 0–1000 scale. List corners in the order a reader sees them when upright: top left, top right, bottom right, bottom left. Mark uncertain when edges or orientation are ambiguous or a corner is outside the image.`;
    const content = previews.flatMap((data, i) => [
      { type: "text", text: snapping ? (i === 0 ? "Image 1 — full scan" : "Image 2 — crease detail") : `Scan ${i + 1}` },
      { type: "image", source: { type: "base64", media_type: "image/jpeg", data } },
    ]);
    const response = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-api-key": apiKey, "anthropic-version": "2023-06-01" },
      body: JSON.stringify({ model: "claude-sonnet-4-6", max_tokens: snapping ? 256 : 8192,
        system: snapPrompt ?? (guided ? guidedInstructions : instructions), messages: [{ role: "user", content }] }),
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
