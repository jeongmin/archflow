import { inflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { svgToPng } from "./png.js";

const SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 50" width="100" height="50"><text x="5" y="30">한글</text></svg>`;
const EMPTY = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10" width="10" height="10"/>`;

function view(png: Uint8Array) {
  return new DataView(png.buffer, png.byteOffset, png.byteLength);
}

function size(png: Uint8Array) {
  return { w: view(png).getUint32(16), h: view(png).getUint32(20) };
}

/** Top-left pixel (assumes 8-bit RGBA). The first pixel is the raw value under any filter type. */
function cornerPixel(png: Uint8Array): number[] {
  const v = view(png);
  const chunks: Buffer[] = [];
  for (let o = 8; o < png.length; ) {
    const len = v.getUint32(o);
    const type = String.fromCharCode(...png.slice(o + 4, o + 8));
    if (type === "IDAT") chunks.push(Buffer.from(png.slice(o + 8, o + 8 + len)));
    o += 12 + len;
  }
  const raw = inflateSync(Buffer.concat(chunks));
  return [...raw.subarray(1, 5)];
}

describe("svgToPng", () => {
  it("the PNG signature and a size of viewBox × scale", async () => {
    const png = await svgToPng(SVG, { scale: 3 });
    expect([...png.slice(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    expect(size(png)).toEqual({ w: 300, h: 150 });
  });

  it("the default scale is 2", async () => {
    expect(size(await svgToPng(SVG))).toEqual({ w: 200, h: 100 });
  });

  it("background shows up in the corner pixel", async () => {
    const png = await svgToPng(EMPTY, { scale: 1, background: "#ff0000" });
    expect(cornerPixel(png)).toEqual([255, 0, 0, 255]);
  });

  it("the default background is not transparent", async () => {
    expect(cornerPixel(await svgToPng(EMPTY, { scale: 1 }))[3]).toBe(255);
  });
});
