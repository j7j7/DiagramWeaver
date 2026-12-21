# PowerPoint export

Choose **File → Export PowerPoint**. A single diagram or an open subdiagram produces one widescreen slide. A presentation can export all slides, the current slide, a numbered slide or a range into one file. The selected slides share a frame so unchanged objects stay in place. Slide variables retain the original deck numbering.

| Content | Match appearance (default) | Editable items |
| --- | --- | --- |
| Slide | One embedded picture | Separate PowerPoint objects in stacking order |
| Plain text, simple solid rectangles, rounded rectangles and ellipses | Included in the slide picture | Native text or shapes when styling allows |
| Resource icons, Lucide symbols, complex shapes and charts | Included in the slide picture | Individual pictures with their labels |
| Linear gradients, mesh gradients and rich styling | Rendered by the viewer | Rendered into each item's picture |
| Frosted glass | Captured with the scene | The picture contains the blurred backdrop from the original position |
| Connections and their labels | Included in the slide picture | One picture behind the items. Moving an endpoint leaves the connection in place |

Both modes export static slides. Playback, transitions and editor interactions remain in Diagram Weaver. For overlapping artwork, use **Match appearance**. PowerPoint may substitute fonts or wrap native text differently. Keep the source diagram for changes to gradients, icon artwork and glass effects. If a frosted panel moves, re-export to update the blur.

## Implementation and alternatives

[PptxGenJS](https://github.com/gitbrent/PptxGenJS) runs in the browser and supports [native shapes](https://gitbrent.github.io/PptxGenJS/docs/api-shapes/) and [embedded images](https://gitbrent.github.io/PptxGenJS/docs/api-images/). The editor loads [local copies of PptxGenJS and JSZip](../src/vendor/powerpoint/README.md) when PowerPoint export starts. Both libraries and their type declarations ship in the repository. A separate viewer renders the visible layers, with culling disabled. The exporter builds the presentation locally without uploading the diagram to a conversion service.

The viewer combines SVG geometry, HTML labels, CSS filters and raster images. [Microsoft 365 supports SVG editing](https://support.microsoft.com/en-us/office/graphics-visuals/edit-svg-images-in-microsoft-365), which could be useful for standalone vector artwork. For composite icons, the current exporter embeds PNGs to keep custom colours, labels and effects together. Low, medium and high quality correspond to 1280 × 720, 2560 × 1440 and 5120 × 2880 for a full slide. High quality uses more memory. Editable mode also needs a separate capture for each complex item.

## Verification

Run `npx playwright test e2e/powerpoint-export.spec.ts` with the project's Playwright setup. The tests inspect slide XML, the embedded pixels, hidden layers, original slide numbers, the save picker and the editor viewport.

For a desktop check, export both modes and open them in PowerPoint. In editable mode, edit a solid rectangle's label and drag a resource icon. Verify that its label moves with it and the connection stays in place. Place a glass panel across the edge of a brightly coloured circle and compare the blur in both exports. Check the gradient direction and transparency at the corners of a non-rectangular shape.
