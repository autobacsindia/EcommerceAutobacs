/**
 * The installer map page that runs inside a WebView (native) or an iframe (web).
 *
 * Why a WebView + Leaflet and not react-native-maps: react-native-webview is
 * already in the app, so there is no new native module and no new store build,
 * and the map is the same Leaflet + OpenStreetMap one the website draws.
 * Leaflet is pinned to 1.9.4 and loaded with a Subresource Integrity hash, so a
 * changed file on the CDN is refused instead of run.
 *
 * The page never shows installer text itself: a tap posts `{ type: 'pick', slug }`
 * back to the app, which draws the card natively. Installer data goes in as JSON
 * with `<` escaped, so no value can close the script tag.
 */

export interface MapPoint {
  slug: string;
  name: string;
  lat: number;
  lng: number;
}

export const LEAFLET_VERSION = '1.9.4';
export const LEAFLET_CSS_SRI = 'sha256-p4NxAoJBhIIN+hmNHrzRCf9tD/miZyoHS5obTRR9BMY=';
export const LEAFLET_JS_SRI = 'sha256-20nQCchB9co0qIjJZRGuk2/Z9VM+kNiyxNV1lvTlZBo=';

/** JSON that is safe inside <script>: no `<`, no line separators. */
export function scriptJson(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

export function mapHtml(points: MapPoint[], opts: { green: string; dark: boolean; single?: boolean }): string {
  const data = scriptJson(points.map((p) => ({ s: p.slug, n: p.name, a: p.lat, o: p.lng })));
  const green = /^#[0-9a-f]{6}$/i.test(opts.green) ? opts.green : '#0a5c33';
  const bg = opts.dark ? '#111413' : '#eef2f0';
  return `<!DOCTYPE html><html><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no">
<link rel="stylesheet" href="https://unpkg.com/leaflet@${LEAFLET_VERSION}/dist/leaflet.css" integrity="${LEAFLET_CSS_SRI}" crossorigin="">
<style>
html,body,#m{margin:0;height:100%;background:${bg}}
.pin{width:30px;height:38px;filter:drop-shadow(0 2px 3px rgba(0,0,0,.3))}
.pin.on{transform:scale(1.2);transform-origin:50% 100%}
.cl{display:flex;align-items:center;justify-content:center;border-radius:50%;background:${green};color:#fff;font:700 13px system-ui,sans-serif;border:3px solid rgba(255,255,255,.9);box-shadow:0 2px 6px rgba(0,0,0,.3)}
.err{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;font:14px system-ui,sans-serif;color:#555;text-align:center;padding:24px}
</style></head><body><div id="m"></div>
<script src="https://unpkg.com/leaflet@${LEAFLET_VERSION}/dist/leaflet.js" integrity="${LEAFLET_JS_SRI}" crossorigin=""></script>
<script>
(function(){
var P=${data}, SINGLE=${opts.single ? 'true' : 'false'}, G='${green}';
function send(m){var s=JSON.stringify(m);if(window.ReactNativeWebView)window.ReactNativeWebView.postMessage(s);else if(window.parent!==window)window.parent.postMessage(s,'*');}
if(!window.L){document.body.insertAdjacentHTML('beforeend','<div class="err">The map could not load. The list below still works.</div>');send({type:'error'});return;}
var map=L.map('m',{zoomControl:false,attributionControl:true,minZoom:3,maxZoom:18,zoomSnap:0.5}).setView([22.5,80.5],4);
L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png',{maxZoom:19,attribution:'&copy; OpenStreetMap'}).addTo(map);
var svg='<svg class="pin" viewBox="0 0 30 38"><path d="M15 1C7.3 1 1 7.2 1 14.9 1 25 15 37 15 37s14-12 14-22.1C29 7.2 22.7 1 15 1z" fill="'+G+'" stroke="#fff" stroke-width="2"/><circle cx="15" cy="15" r="5" fill="#fff"/></svg>';
var pinIcon=L.divIcon({className:'',html:svg,iconSize:[30,38],iconAnchor:[15,37]});
var onIcon=L.divIcon({className:'',html:svg.replace('class="pin"','class="pin on"'),iconSize:[30,38],iconAnchor:[15,37]});
var layer=L.layerGroup().addTo(map), selected=null, me=null, touched=false;
map.on('dragstart',function(){touched=true;});
function draw(){
  layer.clearLayers();
  var z=map.getZoom(), cells={};
  P.forEach(function(p){
    var pt=map.project([p.a,p.o],z), k=z>=13?p.s:Math.floor(pt.x/56)+':'+Math.floor(pt.y/56);
    (cells[k]=cells[k]||[]).push(p);
  });
  Object.keys(cells).forEach(function(k){
    var g=cells[k];
    if(g.length===1){
      var p=g[0], m=L.marker([p.a,p.o],{icon:p.s===selected?onIcon:pinIcon,title:p.n,keyboard:false});
      m.on('click',function(){touched=true;selected=p.s;draw();send({type:'pick',slug:p.s});});
      m.addTo(layer);
    }else{
      var lat=0,lng=0;g.forEach(function(p){lat+=p.a;lng+=p.o;});
      var size=g.length<10?36:g.length<100?42:50;
      var c=L.marker([lat/g.length,lng/g.length],{icon:L.divIcon({className:'',html:'<div class="cl" style="width:'+size+'px;height:'+size+'px">'+g.length+'</div>',iconSize:[size,size]})});
      c.on('click',function(){touched=true;map.fitBounds(L.latLngBounds(g.map(function(p){return [p.a,p.o];})).pad(0.3),{maxZoom:14});});
      c.addTo(layer);
    }
  });
}
function frame(){
  map.invalidateSize();
  if(!P.length)return;
  if(SINGLE||P.length===1){map.setView([P[0].a,P[0].o],14);return;}
  map.fitBounds(L.latLngBounds(P.map(function(p){return [p.a,p.o];})).pad(0.05),{maxZoom:12});
}
map.on('zoomend',draw);
function handle(raw){
  var m;try{m=typeof raw==='string'?JSON.parse(raw):raw;}catch(e){return;}
  if(!m||typeof m!=='object')return;
  if(m.type==='focus'){touched=true;var p=P.filter(function(x){return x.s===m.slug;})[0];if(p){selected=p.s;map.setView([p.a,p.o],Math.max(map.getZoom(),13));draw();}}
  if(m.type==='clear'){selected=null;draw();}
  if(m.type==='frame'){frame();}
  if(m.type==='nome'&&me){map.removeLayer(me);me=null;touched=false;frame();}
  if(m.type==='me'&&typeof m.lat==='number'&&typeof m.lng==='number'){touched=true;
    if(me)map.removeLayer(me);
    me=L.circleMarker([m.lat,m.lng],{radius:8,color:'#fff',weight:3,fillColor:'#1a73e8',fillOpacity:1}).addTo(map);
    map.setView([m.lat,m.lng],11);
  }
}
document.addEventListener('message',function(e){handle(e.data);});
window.addEventListener('message',function(e){handle(e.data);});
// The frame may get its real size after load (iframe, rotation): re-fit until the customer moves the map.
function resized(){if(touched)map.invalidateSize();else frame();}
if(window.ResizeObserver)new ResizeObserver(resized).observe(document.getElementById('m'));
window.addEventListener('resize',resized);
frame();draw();send({type:'ready'});
})();
</script></body></html>`;
}
