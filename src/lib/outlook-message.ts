// Keep the plain-text alternative outside the HTML/inline-image relationship.
export function outlookMessage(table: HTMLTableElement, text: string, responsive: string) {
  const copy = table.cloneNode(true) as HTMLTableElement;
  const id = crypto.getRandomValues(new Uint32Array(4)).join("-");
  const alt = "alternative-" + id;
  const related = "related-" + id;
  const images = Array.from(copy.querySelectorAll("img"), (img, i) => {
    const cid = i + "." + id + "@diagramweaver.invalid";
    const base64 = img.src.slice("data:image/png;base64,".length);
    img.src = "cid:" + cid;
    return { cid, base64 };
  });
  const lines = ["X-Unsent: 1", "MIME-Version: 1.0", 'Content-Type: multipart/alternative; boundary="' + alt + '"', ""];
  function part(boundary: string, type: string, data: string, headers: string[] = []) {
    lines.push(
      "--" + boundary,
      "Content-Type: " + type,
      ...headers,
      "Content-Transfer-Encoding: base64",
      "",
      data.replace(/.{1,76}/g, "$&\r\n").trimEnd(),
    );
  }
  function utf8(value: string) {
    const bytes = new TextEncoder().encode(value);
    let binary = "";
    for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
    return btoa(binary);
  }

  part(alt, "text/plain; charset=UTF-8", utf8(text));
  if (images.length)
    lines.push("--" + alt, 'Content-Type: multipart/related; type="text/html"; boundary="' + related + '"', "");
  part(
    images.length ? related : alt,
    "text/html; charset=UTF-8",
    utf8(
      '<html><head><meta name="viewport" content="width=device-width,initial-scale=1">' +
        responsive +
        "</head><body>" +
        copy.outerHTML +
        "</body></html>",
    ),
  );
  for (const [i, { cid, base64 }] of images.entries()) {
    part(related, "image/png", base64, [
      "Content-ID: <" + cid + ">",
      'Content-Disposition: inline; filename="graphic-' + (i + 1) + '.png"',
    ]);
  }
  if (images.length) lines.push("--" + related + "--");
  lines.push("--" + alt + "--", "");
  return new Blob([lines.join("\r\n")], { type: "message/rfc822" });
}
