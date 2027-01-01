// ARARART 0.17.3 — glass-specific opt-in and screen-space camera mapping.
const clamp=(x,min,max)=>Math.max(min,Math.min(max,x));
const number=(value,fallback)=>value===null||value===undefined||value===''||!Number.isFinite(Number(value))?fallback:Number(value);
export function glassSettings(search=''){
 const p=new URLSearchParams(search);
 return {enabled:p.get('glass')!=='off',refraction:clamp(number(p.get('glassRefraction'),1.8),0,3),facet:clamp(number(p.get('glassFacet'),1.7),0,3),reflection:clamp(number(p.get('glassReflection'),1.45),0,3)};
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
export const GLASS_DECLARATIONS=`
uniform sampler2D artGlassCamera;
uniform vec2 artGlassResolution;
uniform vec4 artGlassUV;
uniform float artGlassVideoActive;
uniform float artGlassRefraction;
uniform float artGlassFacet;
uniform float artGlassReflection;
uniform float artGlassBaseAlpha;
uniform float artGlassIOR;
`;
// Sliders update shared uniforms; they do not require shader recompilation.
export function glassStrength(name,value,current){
 if(name!=='refraction'&&name!=='facet')return current;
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
 if(artGlassVideoActive>0.5){
  vec2 agUV=artGlassUV.xy+gl_FragCoord.xy/max(artGlassResolution,vec2(1.0))*artGlassUV.zw;
  // Snell-inspired screen-space bend plus an independent geometric facet term.
  // The fragment normal includes morph-target normals; derivative normal follows
  // actual morphed triangles even when a software exporter smooths vertex normals.
  vec3 agIncident=-agView;
  vec3 agRay=refract(agIncident,agNormal,1.0/max(1.0,artGlassIOR));
  vec3 agFaceRaw=cross(dFdx(vViewPosition),dFdy(vViewPosition));
  vec3 agFace=length(agFaceRaw)>0.000001?normalize(agFaceRaw):agNormal;
  if(dot(agFace,agNormal)<0.0)agFace=-agFace;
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
`;
export function patchGlassFragment(source){
 const anchor='#include <opaque_fragment>';
 if(!source.includes(anchor))return source; // fail conservatively on a different Three shader
 return GLASS_DECLARATIONS+source.replace(anchor,GLASS_FRAGMENT+'\n'+anchor);
}
