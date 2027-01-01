/**
 * Scene → standalone HTML (single file, 0 external requests). R30: embeds the Scene JSON and inlines
 * the SVG, and includes the YAML source alongside in <script type="text/plain"> for re-extraction.
 * Inlines a library-free pan/zoom (wheel + drag).
 */
import { paletteFor, type Scene } from "@archflow/core";
import { toSvg, type SvgOptions } from "./svg.js";
import { escAttr, escText, jsonForScript, mergeTheme, textForScript } from "./util.js";

export interface HtmlOptions extends SvgOptions {
  /** Document title (<title> + toolbar) */
  title?: string;
  /** If present, the source is included in <script type="text/plain"> (for re-extraction) */
  sourceYaml?: string;
}

/** Library-free pan/zoom (wheel zoom-to-cursor, pointer drag). Fixed viewBox, moves the <g>. */
const PANZOOM = `(function(){
var vp=document.querySelector('.af-viewport');if(!vp)return;var svg=vp.ownerSVGElement;if(!svg)return;
var s=1,tx=0,ty=0,drag=false,px=0,py=0;
function apply(){vp.setAttribute('transform','translate('+tx+' '+ty+') scale('+s+')');}
function ratio(){var r=svg.getBoundingClientRect();return svg.viewBox.baseVal.width/(r.width||1);}
svg.addEventListener('wheel',function(e){e.preventDefault();var r=svg.getBoundingClientRect();var k=ratio();var cx=(e.clientX-r.left)*k;var cy=(e.clientY-r.top)*k;var f=e.deltaY<0?1.1:1/1.1;tx=cx-(cx-tx)*f;ty=cy-(cy-ty)*f;s*=f;apply();},{passive:false});
svg.addEventListener('pointerdown',function(e){drag=true;px=e.clientX;py=e.clientY;svg.style.cursor='grabbing';try{svg.setPointerCapture(e.pointerId);}catch(_){}});
svg.addEventListener('pointermove',function(e){if(!drag)return;var k=ratio();tx+=(e.clientX-px)*k;ty+=(e.clientY-py)*k;px=e.clientX;py=e.clientY;apply();});
function end(e){drag=false;svg.style.cursor='grab';try{svg.releasePointerCapture(e.pointerId);}catch(_){}}
svg.addEventListener('pointerup',end);svg.addEventListener('pointerleave',end);
})();`;

export function toStandaloneHtml(scene: Scene, opts: HtmlOptions = {}): string {
  const theme = mergeTheme(scene, opts.theme);
  const viewer = paletteFor(theme.mode).viewer;
  const title = opts.title ?? "archflow diagram";
  const svg = toSvg(scene, opts);
  const sceneJson = jsonForScript(JSON.stringify(scene));

  const yamlBlock = opts.sourceYaml
    ? `<script type="text/plain" id="af-source-yaml">${textForScript(opts.sourceYaml)}</script>`
    : "";

  return (
    `<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n` +
    `<meta name="viewport" content="width=device-width,initial-scale=1">\n` +
    `<title>${escText(title)}</title>\n` +
    `<style>\n` +
    `html,body{margin:0;height:100%;background:${escText(theme.background)};}\n` +
    `#af-stage{position:fixed;inset:0;overflow:hidden;}\n` +
    `#af-stage svg{width:100%;height:100%;display:block;cursor:grab;touch-action:none;}\n` +
    `.af-toolbar{position:fixed;top:8px;left:8px;z-index:2;font:12px/1.4 system-ui,sans-serif;` +
    `color:${viewer.text};background:${viewer.background};padding:4px 10px;border-radius:6px;` +
    `box-shadow:${viewer.shadow};}\n` +
    `</style>\n</head>\n<body>\n` +
    `<div class="af-toolbar">${escText(title)} · wheel: zoom · drag: pan</div>\n` +
    `<div id="af-stage">${svg}</div>\n` +
    `<script type="application/json" id="af-scene">${sceneJson}</script>\n` +
    yamlBlock +
    (yamlBlock ? "\n" : "") +
    `<script>${PANZOOM}</script>\n` +
    `</body>\n</html>\n`
  );
}

/** (Convenience) helper that reads the embedded Scene back: for viewers and tests */
export function extractSceneJson(html: string): string | null {
  const m = html.match(/<script type="application\/json" id="af-scene">([\s\S]*?)<\/script>/);
  if (!m || m[1] == null) return null;
  return m[1].replace(/\\u003c/g, "<");
}
