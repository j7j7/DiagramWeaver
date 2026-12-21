# PowerPoint browser libraries

Diagram Weaver imports these modules locally when the user exports PowerPoint. No package install, CDN or conversion service is needed for these libraries. They remain third-party code and should be included in dependency and licence reviews.

| Upstream release | Original file | Local file |
| --- | --- | --- |
| [PptxGenJS 4.0.1](https://github.com/gitbrent/PptxGenJS) | `dist/pptxgen.es.js` | `pptxgenjs.js` |
| PptxGenJS 4.0.1 | `types/index.d.ts` | `pptxgenjs.d.ts` |
| [JSZip 3.10.1](https://github.com/Stuk/jszip) | `dist/jszip.js` | `jszip.js` |
| JSZip 3.10.1 | `index.d.ts` | `jszip.d.ts` |

The [third-party notices](../../../public/third-party/powerpoint.txt) ship with the static site. JSZip includes its browser dependencies. Its MIT option is used here.

## Local changes

- PptxGenJS imports the adjacent JSZip module. Its Node-only filesystem, HTTPS, SVG fallback and file-writing branches were removed. The browser path still generates a Blob in memory.
- JSZip's browser bundle resolves its own bundled modules. The two fallbacks to the host's dynamic `require` were removed so the browser build has no external module lookup.
- Line endings and trailing whitespace were normalised. The declaration files retain the upstream API. Use the browser API only.

## Review and updates

Start from the approved npm release archives and compare their contents with the paths above. The original archive integrity values are recorded here for reproducibility.

```text
pptxgenjs@4.0.1 sha512-TeJISr8wouAuXw4C1F/mC33xbZs/FuEG6nH9FG1Zj+nuPcGMP5YRHl6X+j3HSUnS1f3at6k75ZZXPMZlA5Lj9A==
jszip@3.10.1 sha512-xXDvecyTpGLrqFrvkrUSoxxfJI5AH7U8zxxtVclpsUtMCq4JQ290LY8AW5c7Ggnr/Y/oK+bQMbqK2qmtk3pN4g==
```

When updating, review upstream changes, reapply browser adaptations, update notices and integrity values, then run the production build, type checks and [PowerPoint tests](../../../e2e/powerpoint-export.spec.ts) in a clean install. Check that neither library appears in the npm dependency tree. Open both export modes and compare their slide XML and embedded pictures with a known diagram.
