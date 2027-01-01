// ARARART 0.17.5 — glass-specific opt-in and screen-space camera mapping.
const clamp=(x,min,max)=>Math.max(min,Math.min(max,x));
const number=(value,fallback)=>value===null||value===undefined||value===''||!Number.isFinite(Number(value))?fallback:Number(value);
export function glassSettings(search=''){
 const p=new URLSearchParams(search);
 return {enabled:p.get('glass')!=='off',refraction:clamp(number(p.get('glassRefraction'),1.8),0,3),facet:clamp(number(p.get('glassFacet'),1.7),0,3),reflection:clamp(number(p.get('glassReflection'),1.45),0,3),gloss:clamp(number(p.get('glassGloss'),1.9),0,3),surface:p.get('glassSurface')!=='legacy'};
}
export function glassKind(material){
 if(!material||(!material.isMeshStandardMaterial&&!material.isMeshPhysicalMaterial))return null;
 if(Number(material.metalness)>.5)return null;
 if(/^AR GLASS\s*\//i.test(material.name||''))return 'ar';
 return material.isMeshPhysicalMaterial&&Number(material.transmission)>.05?'physical':null;
}
// CSS rects are screen-space; return x/y offset and scale in bottom-up texture coordinates.
// Negative horizontal scale supports different video/canvas mirror states.
export function cameraUV(canvas,video,videoWidth,videoHeight,fit='fill',canvasMirror=false,videoMirror=false){
 if(![canvas.width,canvas.height,video.width,video.height,videoWidth,videoHeight].every(x=>Number.isFinite(x)&&x>0))return null;
 let width=video.width,height=video.height;
 if(fit==='cover'||fit==='contain'){
  const scale=fit==='cover'?Math.max(width/videoWidth,height/videoHeight):Math.min(width/videoWidth,height/videoHeight);
  width=videoWidth*scale;height=videoHeight*scale;
 }
 const left=video.left+(video.width-width)/2,top=video.top+(video.height-height)/2;
 const x0=canvasMirror?canvas.left+canvas.width:canvas.left;
 const x1=canvasMirror?canvas.left:canvas.left+canvas.width;
 const x=(x0-left)/width,dx=(x1-x0)/width;
 return [videoMirror?1-x:x,(top+height-canvas.top-canvas.height)/height,videoMirror?-dx:dx,canvas.height/height];
}
export function glassParameters(material,kind,playback){
 const transmission=kind==='physical'?clamp(number(material.transmission,.95),0,1):1;
 const opacity=kind==='physical'&&playback?clamp(1-transmission*.78,.16,1):clamp(number(material.opacity,.28),.01,1);
 return {opacity,ior:clamp(number(material.ior,1.5),1,2.33),roughness:clamp(number(material.roughness,.08),0,1)};
}
// Camera refraction already includes the real background and is almost opaque.
// Write depth only for fully visible, ordinary depth-tested glass in this mode.
// The older alpha-only/fade/explicit overlay paths retain no depth write.
export function glassSurfaceDepth({camera,enabled,opacity,baseOpacity,depthTest}){
 return !!(camera&&enabled&&depthTest!==false&&Number.isFinite(opacity)&&baseOpacity>0&&opacity>=baseOpacity*.995);
}
export const GLASS_DECLARATIONS=`
uniform sampler2D artGlassCamera;
uniform vec2 artGlassResolution;
uniform vec4 artGlassUV;
uniform float artGlassVideoActive;
uniform float artGlassRefraction;
uniform float artGlassFacet;
uniform float artGlassReflection;
uniform float artGlassGloss;
uniform float artGlassBaseAlpha;
uniform float artGlassIOR;
// Directional studio-light reflections, not a capture of the real environment.
// Angular rectangles emulate softboxes and thin strip lights at a fixed world orientation.
float agPanel(vec3 ray,vec3 direction,vec2 extent,float softness){
 vec3 axis=normalize(direction);
 vec3 right=normalize(cross(vec3(0.0,1.0,0.0),axis));
 vec3 up=cross(axis,right);
 float facing=dot(ray,axis);
 vec2 uv=abs(vec2(dot(ray,right),dot(ray,up)))/max(facing,0.001);
 float d=max(uv.x/extent.x,uv.y/extent.y);
 return step(0.001,facing)*(1.0-smoothstep(1.0-softness,1.0+softness,d));
}
float agPanels(vec3 ray,float rough){
 float blur=0.09+rough*0.72;
 float key=agPanel(ray,vec3(0.50,0.65,0.57),vec2(0.30,0.70),blur);
 float fill=agPanel(ray,vec3(-0.72,0.30,0.47),vec2(0.17,0.85),blur);
 float rim=agPanel(ray,vec3(0.28,0.42,-0.87),vec2(0.25,0.82),blur);
 float strip=agPanel(ray,vec3(-0.36,0.72,-0.45),vec2(0.70,0.13),blur);
 return max(max(key,0.84*fill),max(0.92*rim,0.80*strip));
}
`;
// Sliders update shared uniforms; they do not require shader recompilation.
export function glassStrength(name,value,current){
 if(name!=='refraction'&&name!=='facet'&&name!=='gloss')return current;
 return clamp(number(value,current),0,3);
}
export const GLASS_FRAGMENT=`
 // Normal and view direction are evaluated after the native morph/skinning pipeline.
 vec3 agNormal=normalize(normal);
 vec3 agView=normalize(vViewPosition);
 float agCos=clamp(abs(dot(agNormal,agView)),0.0,1.0);
 float agF0=pow((artGlassIOR-1.0)/(artGlassIOR+1.0),2.0);
 float agFresnel=agF0+(1.0-agF0)*pow(1.0-agCos,4.0);
 float agFade=clamp(diffuseColor.a/max(artGlassBaseAlpha,0.01),0.0,1.0);
 float agRough=clamp(roughnessFactor,0.0,1.0);
 vec3 agSpec=(reflectedLight.directSpecular+reflectedLight.indirectSpecular)*artGlassReflection;
 // The geometric normal is evaluated outside the camera branch and tracks the morphed shape.
 vec3 agFaceRaw=cross(dFdx(vViewPosition),dFdy(vViewPosition));
 vec3 agFace=length(agFaceRaw)>0.000001?normalize(agFaceRaw):agNormal;
 if(dot(agFace,agNormal)<0.0)agFace=-agFace;
 if(artGlassVideoActive>0.5){
  vec2 agUV=artGlassUV.xy+gl_FragCoord.xy/max(artGlassResolution,vec2(1.0))*artGlassUV.zw;
  // Snell-inspired screen-space bend plus an independent geometric facet term.
  // The fragment normal includes morph-target normals; derivative normal follows
  // actual morphed triangles even when a software exporter smooths vertex normals.
  vec3 agIncident=-agView;
  vec3 agRay=refract(agIncident,agNormal,1.0/max(1.0,artGlassIOR));
  vec3 agFaceRay=refract(agIncident,agFace,1.0/max(1.0,artGlassIOR));
  vec2 agBaseSlope=agIncident.xy/max(0.35,-agIncident.z);
  vec2 agBend=agRay.xy/max(0.35,-agRay.z)-agBaseSlope;
  vec2 agFacetBend=agFaceRay.xy/max(0.35,-agFaceRay.z)-agBaseSlope;
  vec2 agDetail=(agFacetBend-agBend)*0.13+(agFace.xy-agNormal.xy)*0.10;
  vec2 agOffset=(agBend*0.17*artGlassRefraction+agDetail*artGlassFacet)*(1.0-0.65*agRough);
  // Bound edge displacement to keep nearby image details and avoid extreme streaks.
  agOffset*=min(1.0,0.25/max(length(agOffset),0.00001));
  agOffset.x*=artGlassResolution.y/max(artGlassResolution.x,1.0);
  agOffset*=artGlassUV.zw;
  vec2 agCoord=clamp(agUV+agOffset,vec2(0.001),vec2(0.999));
  vec3 agCamera=pow(max(texture2D(artGlassCamera,agCoord).rgb,vec3(0.0)),vec3(2.2));
  vec3 agTint=mix(vec3(1.0),sqrt(clamp(diffuseColor.rgb,vec3(0.0),vec3(1.0))),clamp(artGlassBaseAlpha*0.8,0.04,0.65));
  float agMix=clamp(agFresnel*0.65+agRough*0.22+artGlassBaseAlpha*0.12,0.0,0.87);
  outgoingLight=mix(agCamera*agTint,outgoingLight,agMix)+agSpec*0.65+vec3(0.025)*agFresnel*artGlassReflection;
  // Camera pixels are already incorporated. Near-opaque compositing avoids an
  // unwarped duplicate of the real backdrop showing through the refracted image.
  diffuseColor.a=agFade*mix(0.985,1.0,agFresnel);
 }else{
  outgoingLight+=agSpec*0.65+vec3(0.04)*agFresnel*artGlassReflection;
  diffuseColor.a=agFade*clamp(artGlassBaseAlpha+agFresnel*0.5*min(artGlassReflection,1.0),0.0,1.0);
 }
 // Add separate facet reflections AFTER the camera/refraction composite.
 // Three's view matrix contains world-to-view rotation; row-vector multiplication
 // with w=0 applies the inverse rotation without camera translation.
 if(artGlassGloss>0.0){
  vec3 agSmoothWorld=normalize((vec4(reflect(-agView,agNormal),0.0)*viewMatrix).xyz);
  vec3 agFacetWorld=normalize((vec4(reflect(-agView,agFace),0.0)*viewMatrix).xyz);
  float agSmoothLight=agPanels(agSmoothWorld,agRough);
  float agFacetLight=agPanels(agFacetWorld,agRough);
  float agCut=smoothstep(0.025,0.18,length(agFace-agNormal));
  float agPanelLight=mix(agSmoothLight,agFacetLight,0.20+0.80*agCut);
  float agFaceCos=clamp(abs(dot(agFace,agView)),0.0,1.0);
  float agFaceFresnel=agF0+(1.0-agF0)*pow(1.0-agFaceCos,4.0);
  float agGlossMask=clamp(agPanelLight*(0.20+0.58*max(agFresnel,agFaceFresnel))*artGlassGloss*(1.0-0.82*agRough),0.0,0.83);
  // Screen-space refraction stays identical, including when the new slider is zero.
  // White, high-luminance panels remain visible over bright and dark video.
  outgoingLight=mix(outgoingLight,vec3(1.55,1.62,1.70),agGlossMask);
 }
`;
export function patchGlassFragment(source){
 const anchor='#include <opaque_fragment>';
 if(!source.includes(anchor))return source; // fail conservatively on a different Three shader
 return GLASS_DECLARATIONS+source.replace(anchor,GLASS_FRAGMENT+'\n'+anchor);
}
