import * as T from 'three';

// Presentation only. Work on the already sorted frame so the same filter
// follows free movement and source playback without any reprojection history.
export function detailLayer(renderer:T.WebGLRenderer,host:HTMLElement,reference:number[],initial:boolean){
  const canvas=renderer.domElement,ratio=renderer.getPixelRatio();
  const gl=renderer.getContext(),max=Math.min(renderer.capabilities.maxTextureSize,gl.getParameter(gl.MAX_RENDERBUFFER_SIZE));
  const ui=document.createElement('div');
  ui.style.cssText='position:absolute;top:12px;right:12px;display:flex;align-items:center;gap:8px;padding:5px;border-radius:10px;background:#081412d9;z-index:4;pointer-events:auto';
  const button=document.createElement('button'),amount=document.createElement('input');
  button.type='button';button.dataset.memoDetail='true';
  button.style.cssText='font:600 13px system-ui;padding:7px 10px;border:1px solid #78958d;border-radius:6px;cursor:pointer;white-space:nowrap';
  amount.type='range';amount.min='0';amount.max='100';amount.value='65';
  amount.setAttribute('aria-label','Detail strength');amount.title='Detail strength';
  amount.style.cssText='width:84px;min-width:0;accent-color:#b6f8c9;margin:0 5px 0 0';
  ui.append(button,amount);host.append(ui);
  const post=new T.Scene(),cam=new T.OrthographicCamera(-1,1,1,-1,0,1);
  const geom=new T.PlaneGeometry(2,2);
  let frame:T.FramebufferTexture|undefined;
  const shader=new T.ShaderMaterial({
    depthWrite:false,depthTest:false,toneMapped:false,blending:T.NoBlending,
    uniforms:{mood:{value:new T.Vector3()},original:{value:null},stepUV:{value:new T.Vector2()},strength:{value:.65}},
    vertexShader:`varying vec2 v;void main(){v=uv;gl_Position=vec4(position.xy,0.,1.);}`,
    fragmentShader:`
      varying vec2 v;
      uniform sampler2D original;
      uniform vec2 stepUV;
      uniform float strength;uniform vec3 mood;
      float lum(vec3 c){return dot(c,vec3(.2126,.7152,.0722));}
      float sampleY(vec2 offset){return lum(texture2D(original,v+offset*stepUV).rgb);}
      void main(){
        vec3 rgb=texture2D(original,v).rgb;
        float y=lum(rgb);
        float a=sampleY(vec2(-.6,0)),b=sampleY(vec2(.6,0));
        float c=sampleY(vec2(0,-.6)),d=sampleY(vec2(0,.6));
        float nearY=(a+b+c+d)*.25;
        float lo=min(min(a,b),min(c,d)),hi=max(max(a,b),max(c,d));
        float farY=(sampleY(vec2(1.05,1.05))+sampleY(vec2(-1.05,1.05))+
                    sampleY(vec2(1.05,-1.05))+sampleY(vec2(-1.05,-1.05)))*.25;
        float edge=length(vec2(a-b,c-d));
        float gain=(1.-.7*smoothstep(.16,.55,edge))*smoothstep(.002,.018,abs(y-farY)+hi-lo);
        // Smooth along contours and preserve the gradient across them.
        vec2 normal=vec2(a-b,c-d)/(edge+.0001);
        vec2 tangent=vec2(-normal.y,normal.x)*.37;
        float along=(sampleY(tangent)+sampleY(-tangent))*.5;
        float base=mix(y,along,.52*smoothstep(.02,.2,edge));
        float detail=(base-nearY)*1.28+(nearY-farY)*.5;
        float bound=.008+min(.055,(hi-lo)*.32);
        float change=base-y+strength*gain*clamp(detail,-min(bound,.014+max(0.,y-lo)),min(bound,.014+max(0.,hi-y)));
        vec3 col=rgb+change;
        if(mood.x>0.){
          float rim=smoothstep(.24,.67,length(v-.5));
          vec2 blur=stepUV*1.65;
          vec3 soft=(texture2D(original,v+blur).rgb+texture2D(original,v-blur).rgb+
            texture2D(original,v+vec2(blur.x,-blur.y)).rgb+texture2D(original,v+vec2(-blur.x,blur.y)).rgb)*.25;
          col=mix(col,soft,rim*mood.x*(.19+.37*mood.y));
          float bloom=smoothstep(.53,.97,lum(soft))*mood.x;
          col+=bloom*vec3(.051,.033,.012);
          col*=1.-.17*rim*mood.x;
          col+=mood.x*vec3(.019,.009,.002)*(1.-y);
        }
        gl_FragColor=vec4(clamp(col,0.,1.),1.);
      }`
  });
  post.add(new T.Mesh(geom,shader));
  let enabled=initial&&max>=3840;
  function resize(){
    const w=host.clientWidth,h=host.clientHeight;
    if(!w||!h)return;
    const aspect=Math.abs(w/h-16/9)<.002?16/9:w/h;
    const width=aspect>=1?Math.min(3840,Math.round(2160*aspect)):Math.min(2160,Math.round(3840*aspect));
    const height=Math.round(width/aspect);
    const active=enabled&&width>0&&height>0;
    const W=active?width:w,H=active?height:h;
    renderer.setDrawingBufferSize(W,H,active?1:ratio);
    canvas.style.width='100%';canvas.style.height='100%';

    if(frame&&(!active||frame.image.width!==W||frame.image.height!==H)){
      frame.dispose();frame=undefined;shader.uniforms.original.value=null;
    }
    if(active&&!frame){
      frame=new T.FramebufferTexture(W,H);
      frame.minFilter=frame.magFilter=T.LinearFilter;frame.generateMipmaps=false;
      shader.uniforms.original.value=frame;
    }
    shader.uniforms.stepUV.value.set(1/Math.max(1,reference[0]),1/Math.max(1,reference[1]));
    button.disabled=max<3840;
    button.textContent=active?'2160p · On':'2160p · Off';
    button.setAttribute('aria-pressed',String(active));
    button.title=active?'Rendering '+W+' × '+H+' · switch to original':'Enable 2160p rendering and detail enhancement';
    button.style.background=active?'#b6f8c9':'#162420';button.style.color=active?'#102619':'#fff';
    amount.style.display=active?'block':'none';
  }
  button.onclick=()=>{enabled=!enabled;resize();button.blur()};
  amount.oninput=()=>{shader.uniforms.strength.value=Number(amount.value)/100};
  function useLayer(){return enabled&&frame&&!renderer.xr.isPresenting&&canvas.dataset.pixel!=='1'}
  function render(scene:T.Scene,camera:T.Camera){
    if(!frame||!useLayer()){renderer.render(scene,camera);return}
    renderer.render(scene,camera);
    renderer.copyFramebufferToTexture(frame);
    const app=window as any,m=app.livingMemory&&app.memoryMood;
    shader.uniforms.mood.value.set(m?.level||0,m?.close||0,m?.quiet||0);
    renderer.render(post,cam);
  }
  // Reduce scalloping between adjacent splats at high magnification.
  function floorFactor(){return useLayer()? 2.25 : 1}
  return {resize,render,floorFactor,dispose(){ui.remove();frame?.dispose();shader.dispose();geom.dispose()}};
}
