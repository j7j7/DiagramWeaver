import { useState } from "react";
import { createRoot } from "react-dom/client";
import { PresentationPlayer } from "@/components/editor/presentation-player";
import { PresentationIconUrls } from "@/components/diagram/resource-icon";
import { StaticResolvedThemeProvider } from "@/components/theme-provider";
import { TooltipProvider } from "@/components/ui/tooltip";
import type { HtmlPresentation } from "@/lib/html-export";

const data: HtmlPresentation = JSON.parse(document.getElementById("presentation")!.textContent!);
const icons = new Map(data.icons);

function StandalonePlayer() {
  const [open, setOpen] = useState(true);
  const [index, setIndex] = useState(0);
  const [slides, setSlides] = useState(data.slides);

  return (
    <StaticResolvedThemeProvider resolvedTheme={data.theme}>
      <TooltipProvider>
        <PresentationIconUrls.Provider value={icons}>
          <button onClick={() => setOpen(true)}>Resume presentation</button>
          <PresentationPlayer
            open={open}
            onOpenChange={setOpen}
            currentIndex={index}
            onIndexChange={setIndex}
            slides={slides}
            slideDiagrams={data.diagrams}
            sourceNumbering={data.numbering}
            onApplyZoomToCurrentSlide={(zoom) => setSlides(slides.map((s, i) => i === index ? { ...s, autoZoomLevel: zoom } : s))}
            onApplyZoomToAllSlides={(zoom) => setSlides(slides.map((s) => ({ ...s, autoZoomLevel: zoom })))}
          />
        </PresentationIconUrls.Provider>
      </TooltipProvider>
    </StaticResolvedThemeProvider>
  );
}

createRoot(document.getElementById("player")!).render(<StandalonePlayer />);
