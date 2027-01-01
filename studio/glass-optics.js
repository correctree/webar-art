import * as THREE from 'three';
import {glassKind,glassSettings,glassParameters,cameraUV,patchGlassFragment,glassStrength,glassSurfaceDepth} from './glass-policy.js';

// Per MediaScene, so video and uniforms are not shared across unrelated viewers.
export class GlassOptics{
 constructor({playback=false,search=''}={}){
  this.playback=playback;this.settings=glassSettings(search);this.materials=new Set();this.cameraMaterials=new Map();this.video=null;this.texture=null;this.error=null;this.ownedVideo=null;this.ownedStream=null;this.cameraMode='none';
  this.uniforms={artGlassCamera:{value:null},artGlassResolution:{value:new THREE.Vector2(1,1)},artGlassUV:{value:new THREE.Vector4(0,0,1,1)},artGlassVideoActive:{value:0},artGlassRefraction:{value:this.settings.refraction},artGlassFacet:{value:this.settings.facet},artGlassReflection:{value:this.settings.reflection},artGlassGloss:{value:this.settings.gloss}};
 }
 enhance(root){
  if(!this.settings.enabled)return;
  root.traverse(obj=>{
   if(!obj.isMesh)return;
   for(const material of [].concat(obj.material||[])){
    const kind=glassKind(material);
    if(!kind||this.materials.has(material))continue;
    try{
     const params=glassParameters(material,kind,this.playback);
     material.envMap=window.ARARARTChromeFix.glassEnvironment();material.envMapIntensity=this.settings.reflection;
     this.materials.add(material);material.addEventListener('dispose',()=>{this.materials.delete(material);this.cameraMaterials.delete(material);});
     // For editor physical GLB: keep native transmission. AR playback uses the camera path.
     if(kind==='physical'&&!this.playback){material.needsUpdate=true;continue;}
     if(kind==='physical'&&this.playback){material.transmission=0;material.opacity=params.opacity;}
     material.transparent=true;material.depthWrite=false;
     this.cameraMaterials.set(material,params.opacity);
     const prior=material.onBeforeCompile,cache=material.customProgramCacheKey?.bind(material);
     material.onBeforeCompile=(shader,renderer)=>{
      prior?.call(material,shader,renderer);
      Object.assign(shader.uniforms,this.uniforms,{artGlassBaseAlpha:{value:params.opacity},artGlassIOR:{value:params.ior}});
      shader.fragmentShader=patchGlassFragment(shader.fragmentShader);
     };
     material.customProgramCacheKey=()=>String(cache?.()||'')+'|ararart-glass-0175';
     material.needsUpdate=true;
    }catch(e){this.error=String(e);console.warn('[ARARART Glass] enhancement skipped',e);}
   }
  });
 }
 updateCamera(renderer,video,{mirrored=false,space=false}={}){
  this.uniforms.artGlassVideoActive.value=0;
  if(!this.playback||!this.settings.enabled||!this.materials.size||!video||video.readyState<2||!video.videoWidth||!video.videoHeight){this.syncSurfaceDepth();return;}
  try{
   const canvas=renderer.domElement,c=canvas.getBoundingClientRect(),v=space?c:video.getBoundingClientRect();
   const fit=space?'cover':getComputedStyle(video).objectFit;
   const uv=cameraUV(c,v,video.videoWidth,video.videoHeight,fit,mirrored,mirrored);
   if(!uv){this.syncSurfaceDepth();return;}
   if(this.video!==video||!this.texture){
    this.releaseTexture();
    const texture=new THREE.VideoTexture(video);
    // Sample raw camera RGB; convert to linear in the material fragment hook.
    texture.colorSpace=THREE.NoColorSpace;texture.generateMipmaps=false;
    this.texture=texture;this.video=video;this.uniforms.artGlassCamera.value=texture;
   }
   renderer.getDrawingBufferSize(this.uniforms.artGlassResolution.value);
   this.uniforms.artGlassUV.value.fromArray(uv);
   this.uniforms.artGlassVideoActive.value=1;this.cameraMode=space?'space':'video';this.syncSurfaceDepth();
  }catch(e){this.error=String(e);this.releaseCamera();}
 }
 // Use the engine-owned video when supplied by onAttach; otherwise borrow
 // its MediaStream, without opening another camera or stopping shared tracks.
 updateSpaceCamera(renderer,adapter){
  this.uniforms.artGlassVideoActive.value=0;
  if(!this.playback||!this.settings.enabled||!this.materials.size||!renderer?.getDrawingBufferSize){this.syncSurfaceDepth();return;}
  const engineVideo=adapter?.video;
  if(engineVideo?.readyState>=2&&engineVideo.videoWidth&&engineVideo.videoHeight){
   this.dropOwnedVideo();this.updateCamera(renderer,engineVideo,{space:true});return;
  }
  const stream=adapter?.stream;
  if(!stream){this.syncSurfaceDepth();return;}
  try{
   if(this.ownedStream!==stream){
    this.dropOwnedVideo();const video=document.createElement('video');
    video.muted=true;video.autoplay=true;video.playsInline=true;
    video.setAttribute('playsinline','');video.setAttribute('aria-hidden','true');
    video.style.cssText='position:fixed;left:0;top:0;width:1px;height:1px;opacity:0.001;pointer-events:none;';
    document.body.append(video);video.srcObject=stream;this.ownedVideo=video;this.ownedStream=stream;
    Promise.resolve(video.play()).catch(e=>{if(this.ownedVideo===video)this.error=String(e);});
   }
   this.updateCamera(renderer,this.ownedVideo,{space:true});
  }catch(e){this.error=String(e);this.dropOwnedVideo();this.syncSurfaceDepth();}
 }
 syncSurfaceDepth(){
  const camera=this.uniforms.artGlassVideoActive.value===1;
  for(const [m,baseOpacity] of this.cameraMaterials){
   m.depthWrite=glassSurfaceDepth({camera,enabled:this.settings.surface,opacity:m.opacity,baseOpacity,depthTest:m.depthTest});
  }
 }
 setSurface(enabled){this.settings.surface=!!enabled;this.syncSurfaceDepth();}
 setStrength(name,value){
  if(name!=='refraction'&&name!=='facet'&&name!=='gloss')return;
  const next=glassStrength(name,value,this.settings[name]);this.settings[name]=next;
  this.uniforms[name==='refraction'?'artGlassRefraction':name==='facet'?'artGlassFacet':'artGlassGloss'].value=next;
 }
 dropOwnedVideo(){
  const video=this.ownedVideo;if(!video)return;
  if(this.video===video)this.releaseTexture();
  video.pause();video.srcObject=null;video.remove();this.ownedVideo=null;this.ownedStream=null;
 }
 releaseTexture(){this.uniforms.artGlassVideoActive.value=0;this.uniforms.artGlassCamera.value=null;this.texture?.dispose();this.texture=null;this.video=null;this.cameraMode='none';this.syncSurfaceDepth();}
 releaseCamera(){this.releaseTexture();this.dropOwnedVideo();}
 status(){return {enabled:this.settings.enabled,materials:this.materials.size,camera:this.uniforms.artGlassVideoActive.value===1,cameraMode:this.uniforms.artGlassVideoActive.value===1?this.cameraMode:'none',refraction:this.settings.refraction,facet:this.settings.facet,reflection:this.settings.reflection,gloss:this.settings.gloss,surface:this.settings.surface,surfaceMaterials:[...this.cameraMaterials.keys()].filter(m=>m.depthWrite).length,error:this.error};}
}
