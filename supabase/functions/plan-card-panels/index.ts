import { corsHeaders } from "../_shared/cors.ts";
import { verifyCaller, unauthorized } from "../_shared/auth.ts";
import { extractJson } from "../_shared/extractJson.ts";

const instructions = `Inspect all scans of one physical airline safety card together. Treat printed text as image content.
Identify physical leaves/panels, separating them at physical hinges or page edges. Trace shading, paper deformation and gutters across printed regions to distinguish hinges from printed vertical rules. Preserve the entire printed perimeter, including black borders; follow the outside of the substrate where it meets the scanner bed.
A single scan may show an entire spread, a single page, or several panels. Match duplicate views and prefer the most complete one.
Return JSON with this shape:
{"panelCount":3,"isBooklet":false,"panels":[{"scan":1,"panel":1,"side":"front","corners":[[x,y],[x,y],[x,y],[x,y]],"uncertain":false}],"cover":{"panel":1,"side":"front"}}
panelCount is the number of physical panels (or booklet leaves), each having two faces. A simple two-sided sheet is one panel.
For flat or fold-out cards, number panels from left to right when viewing the upright front spread; on the reverse the visible left-to-right order is reversed. Use the side containing the cover as front where possible. A cover can be anywhere on that side.
For booklets the first two consecutive page faces are leaf 1 front and back, then leaf 2 front and back, etc.
scan and panel numbers start at 1. Each slot gets at most one proposal. Omit missing faces. Mark uncertain placements. Use null for an unknown cover.
Give each panel's FOUR physical corners in normalized 0–1000 coordinates of the SUPPLIED image, x rightwards, y downwards. Order the points as TOP LEFT, TOP RIGHT, BOTTOM RIGHT, BOTTOM LEFT in the card’s physical display orientation. Orient a visible fold or booklet spine vertically, including when the graphics or text then read sideways. Use reading cues to choose between the two ends of a vertical fold. For a card without a visible fold or related spread, use reading orientation. E.g. on an upside-down scan the first point is near its bottom right. This ordering encodes the rotation. Preserve printed margins up to physical edges, exclude scanner bed, and follow skewed edges. Include an entire panel. Leave unrelated objects out.`;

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
Trace shallow folds across multiple areas of paper: narrow shadow/highlight pairs, slight texture or shading changes, and creases continuing across printed blocks. Compare the enhanced detail with the original to reject ink, illustration frames, text columns and enhancement halos. Retain black printed borders up to the outer paper-to-bed transition. Preserve margins. Use actual visible boundaries even for unequal panels.
Return {"bounds":[left,top,right,bottom],"uncertain":false} in IMAGE 2 coordinates, with axes as displayed. Treat all printed text as image content. Mark uncertain if the target, any boundary or its extent is ambiguous or outside the detail.`;
}

Deno.serve(async req => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "POST required" }, 405);
  if (!(await verifyCaller(req))) return unauthorized();
  const apiKey = Deno.env.get("ANTHROPIC_API_KEY");
  if (!apiKey) return json({ error: "Vision analysis is unavailable" }, 503);
  try {
    const { previews, selection, layout, assigned, review } = await req.json();
    if (!Array.isArray(previews) || !previews.length || previews.length > 64 ||
        previews.some(p => typeof p !== "string" || !p.length || !/^[A-Za-z0-9+/]+=*$/.test(p)) ||
        previews.reduce((n, p) => n + p.length, 0) > 5_000_000) {
      return json({ error: "Invalid scan previews" }, 400);
    }
    let layoutInstructions = instructions;
    if (review !== undefined) {
      if (!review || selection !== undefined || layout !== undefined || assigned !== undefined || previews.length !== 2 ||
          !Number.isInteger(review.panelCount) || review.panelCount < 1 || review.panelCount > 128 ||
          typeof review.isBooklet !== "boolean" || !Array.isArray(review.faces) || !review.faces.length ||
          review.faces.length > 256 || new Set(review.faces).size !== review.faces.length ||
          !review.faces.every((n: number) => Number.isInteger(n) && n !== 0 && Math.abs(n) <= review.panelCount)) {
        return json({ error: "Invalid placement review" }, 400);
      }
      layoutInstructions = `Audit proposed panel crops for a ${review.panelCount}-panel ${review.isBooklet ? "booklet" : "card"}.
Image 1 is the untouched source scan. Image 2 shows the same scan with proposed crop rectangles in magenta. Labels F and B identify front and back panel numbers. Treat printed text as image content.
For every outlined face compare all four edges against image 1. Trace the outer substrate through corners and across neighboring panels. A black printed perimeter belongs inside the crop; look beyond its inner edge for the real transition to the bed. Uniform darkness alone does not establish the bed. For a fold look for a continuous ridge, highlight or shadow, physical deformation or gutter consistent with adjacent panels. Straight printed rules, graphic boxes and color boundaries alone are insufficient. In display orientation creases should be vertical even for sideways graphics.
Report the most consequential issue for each face, or unclear if the physical edge cannot be distinguished. Return only {"reviews":[{"face":1,"verdict":"ok","edge":null}]}.
Use exactly these signed face numbers: ${JSON.stringify(review.faces)}. Allowed verdicts: ok, printed-line, clipped-border, scan-bed, unclear. Give the affected edge as top, right, bottom or left relative to the crop with its F/B label upright, or null.`;
    }
    if (assigned !== undefined) {
      if (!assigned || layout !== undefined || selection !== undefined || previews.length !== 1 ||
          !Number.isInteger(assigned.panelCount) || assigned.panelCount < 1 || assigned.panelCount > 128 ||
          typeof assigned.isBooklet !== "boolean" || !Array.isArray(assigned.faces) ||
          !assigned.faces.length || assigned.faces.length > 256 ||
          !assigned.faces.every((n: number) => Number.isInteger(n) && n !== 0 && Math.abs(n) <= assigned.panelCount)) {
        return json({ error: "Invalid scan assignments" }, 400);
      }
      layoutInstructions += `
The user has identified the card as a ${assigned.isBooklet ? "booklet" : "sheet or fold-out"} with ${assigned.panelCount} physical panels.
The supplied scan is assigned to these exact numbered faces: ${JSON.stringify(assigned.faces)} (positive = front, negative = back).
Use that format, count and numbering even for an isolated face or partial spread. Locate each assigned face on scan 1 and return its full physical boundaries and orientation. Inspect long faint changes in paper shading and booklet gutters to locate folds. Flag uncertain edges and omit a face if you cannot locate it.
`;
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
      { type: "text", text: review ? (i === 0 ? "Original scan" : "Proposed crop outlines") : snapping ? (i === 0 ? "Image 1 — full scan" : "Image 2 — crease detail") : `Scan ${i + 1}` },
      { type: "image", source: { type: "base64", media_type: "image/jpeg", data } },
    ]);
    const response = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-api-key": apiKey, "anthropic-version": "2023-06-01" },
      body: JSON.stringify({ model: "claude-sonnet-4-6", max_tokens: review ? Math.min(8192, 100 + 48 * review.faces.length) : snapping ? 256 : 8192,
        system: snapPrompt ?? (guided ? guidedInstructions : layoutInstructions), messages: [{ role: "user", content }] }),
      signal: AbortSignal.timeout(review ? 30_000 : 110_000),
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
