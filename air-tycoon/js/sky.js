// 天空、地景、雲層與光照。自訂 shader 直接輸出顯示色彩（sRGB）。
(function () {
  const T = THREE, RAD = Math.PI / 180, lerp = (a, b, t) => a + (b - a) * t, clamp = (x, a, b) => Math.max(a, Math.min(b, x));
  const v3 = h => (h.length < 7 && (h = '#' + h[1] + h[1] + h[2] + h[2] + h[3] + h[3]), 0) || new T.Vector3(parseInt(h.slice(1, 3), 16) / 255, parseInt(h.slice(3, 5), 16) / 255, parseInt(h.slice(5, 7), 16) / 255);
  // 太陽高度角 → 色盤
  const KEY = [
    [-18, '#02050d', '#0a1322', '#0a1322', '#9fb6e6', .75, .34, '#5b6f9c', '#0c1220'],
    [-8, '#07122b', '#27365c', '#5a3f58', '#9fb6e6', .7, .36, '#66779f', '#1a2236'],
    [-3, '#17325f', '#7d7f9c', '#e0784a', '#ffb489', .7, .74, '#b89aa0', '#4b5068'],
    [2, '#2d5c98', '#dfb79b', '#ff9b52', '#ffa257', 1.8, .92, '#ffd2a8', '#8a7f8c'],
    [9, '#2f6fb8', '#d9dcd6', '#ffd39a', '#ffd6a0', 2.7, 1, '#fff0d8', '#8f9fb0'],
    [25, '#256bbf', '#b9d8ee', '#d9e8f0', '#fff1d8', 3.2, .95, '#ffffff', '#97adc2'],
    [90, '#1b5cb3', '#a6cfee', '#c4e0f2', '#fff8ec', 3.4, 1, '#ffffff', '#9ab2c9'],
  ].map(k => ({ e: k[0], zen: v3(k[1]), hor: v3(k[2]), warm: v3(k[3]), sun: v3(k[4]), sunI: k[5], amb: k[6], lit: v3(k[7]), shd: v3(k[8]) }));
  function palette(el) {
    let i = 0; while (i < KEY.length - 2 && el > KEY[i + 1].e) i++;
    const a = KEY[i], b = KEY[i + 1], t = clamp((el - a.e) / (b.e - a.e), 0, 1), o = {};
    for (const k of ['zen', 'hor', 'warm', 'sun', 'lit', 'shd']) o[k] = a[k].clone().lerp(b[k], t);
    o.sunI = lerp(a.sunI, b.sunI, t); o.amb = lerp(a.amb, b.amb, t); o.night = clamp((-el - 1) / 7, 0, 1); return o;
  }
  // 太陽方位：回傳 {el, az}（度），az 由北順時針
  function sunAt(lat, lon, date) {
    const d = (date - Date.UTC(date.getUTCFullYear(), 0, 1)) / 864e5, dec = -23.44 * Math.cos(2 * Math.PI * (d + 10) / 365), h = ((date.getUTCHours() + date.getUTCMinutes() / 60 + date.getUTCSeconds() / 3600) - 12) * 15 + lon;
    const s = Math.sin, c = Math.cos, el = Math.asin(s(lat * RAD) * s(dec * RAD) + c(lat * RAD) * c(dec * RAD) * c(h * RAD));
    const az = Math.atan2(-s(h * RAD) * c(dec * RAD), (s(dec * RAD) - s(lat * RAD) * s(el)) / c(lat * RAD));
    return { el: el / RAD, az: az / RAD, dec, h };
  }
  const NOISE = `
  float h21(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}
  float vn(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(h21(i),h21(i+vec2(1,0)),f.x),mix(h21(i+vec2(0,1)),h21(i+vec2(1,1)),f.x),f.y);}
  float fbm(vec2 p){float a=.5,s=0.;for(int i=0;i<4;i++){s+=a*vn(p);p=p*2.03+17.;a*=.5;}return s;}`;
  const SKYF = `uniform vec3 zen,hor,warm,sunC,sun;uniform float night;
  vec3 skyCol(vec3 d){float h=max(d.y,0.);float ca=dot(normalize(d.xz+1e-4),normalize(sun.xz+1e-4));float w=pow(clamp(ca*.5+.5,0.,1.),2.5)*exp(-h*5.);
   vec3 b=mix(hor,warm,w);vec3 c=mix(b,zen,1.-exp(-h*4.2));float s=max(dot(d,sun),0.);c+=sunC*(pow(s,350.)*.35+pow(s,40.)*.1+pow(s,6.)*.045)*(1.-night);return c;}`;

  class Env {
    constructor(renderer) {
      this.r = renderer; this.u = { zen: { value: v3('#1b5cb3') }, hor: { value: v3('#a6cfee') }, warm: { value: v3('#c4e0f2') }, sunC: { value: v3('#fff1d8') }, sun: { value: new T.Vector3(.4, .6, .5).normalize() }, night: { value: 0 }, lit: { value: v3('#ffffff') }, shd: { value: v3('#97adc2') }, haze: { value: 0 }, time: { value: 0 } };
      this.pm = new T.PMREMGenerator(renderer); this.envS = new T.Scene(); this.lastKey = '';
      this.dome = new T.Mesh(new T.SphereGeometry(1, 40, 24), new T.ShaderMaterial({ uniforms: this.u, side: T.BackSide, depthWrite: false, depthTest: false, vertexShader: 'varying vec3 d;void main(){d=position;vec4 p=projectionMatrix*mat4(mat3(modelViewMatrix))*vec4(position*100.,1.);gl_Position=p.xyww;}',
        fragmentShader: `varying vec3 d;uniform float haze;${NOISE}${SKYF}
        void main(){vec3 n=normalize(d);vec3 c=skyCol(n);float s=dot(n,sun);c+=sunC*smoothstep(.99965,.9998,s)*2.*(1.-night);
         if(night>.05&&n.y>0.){vec2 q=n.xz/(1.+n.y)*150.;vec2 i=floor(q);float r=h21(i);vec2 f=fract(q)-.5;float st=step(.965,r)*smoothstep(.16*r,.0,length(f-(vec2(h21(i+3.),h21(i+7.))-.5)*.6));c+=st*night*smoothstep(.02,.25,n.y)*(.5+.5*h21(i+9.));
          vec2 m=n.xz/(1.+n.y);c+=vec3(.05,.06,.1)*night*smoothstep(.45,.0,abs(m.x*.8+m.y*.6+.1+.12*fbm(m*4.)))*fbm(m*9.)*n.y;}
         c=mix(c,mix(hor,warm,.3),haze);c+=(h21(gl_FragCoord.xy)-.5)/255.;gl_FragColor=vec4(c,1.);}` }));
      this.dome.frustumCulled = false; this.dome.renderOrder = -10;
      this.envU = { ...this.u, sunI: { value: 1 }, gnd: { value: v3('#8a99a6') } };
      const em = new T.Mesh(new T.SphereGeometry(20, 32, 20), new T.ShaderMaterial({ uniforms: this.envU, side: T.BackSide, vertexShader: 'varying vec3 d;void main(){d=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}', fragmentShader: `varying vec3 d;uniform float sunI;uniform vec3 gnd;${SKYF}void main(){vec3 n=normalize(d);vec3 c=n.y>0.?skyCol(n):mix(mix(hor,warm,.2),gnd,smoothstep(0.,-.25,n.y));c=pow(c,vec3(2.2));c=mix(c,vec3(dot(c,vec3(.33,.45,.22))),.5)*(1.12+night*1.6);c+=sunC*smoothstep(.985,.998,dot(n,sun))*sunI*5.;gl_FragColor=vec4(c,1.);}` })); this.envS.add(em);
      this.light = new T.DirectionalLight('#fff', 3); this.light.castShadow = true; this.light.shadow.mapSize.set(2048, 2048); this.light.shadow.bias = -.0004; this.light.shadow.normalBias = .04;
      this.hemi = new T.HemisphereLight('#cfe4ff', '#8a8f86', .5); this.fog = new T.Fog('#bcd', 800, 14000);
    }
    attach(scene) { scene.add(this.dome, this.light, this.light.target, this.hemi); scene.fog = this.fog; this.scene = scene; }
    // rel：太陽相對機首的角度（順時針，度）
    set(el, rel, gnd = '#8a99a6', ov = 0) {
      const p = palette(el); if (ov) { const g = v3('#aab4bd').multiplyScalar(clamp(p.amb, .1, 1) * (1 - ov * .22)); for (const [k, m] of [['zen', .82], ['hor', .9], ['warm', .97], ['lit', .7], ['shd', .7]]) p[k].lerp(k === 'zen' ? g.clone().multiplyScalar(.8) : g, m * ov); p.sun.lerp(v3('#dfe6ee'), ov * .8); p.sunI *= 1 - .8 * ov; p.amb *= 1 + ov * .25; }
      this.ov = ov; this.dusk = clamp((6 - el) / 8, 0, 1); const u = this.u, e2 = Math.max(el, -4) * RAD, r = rel * RAD; for (const [k, s] of [['zen', 'zen'], ['hor', 'hor'], ['warm', 'warm'], ['sunC', 'sun'], ['lit', 'lit'], ['shd', 'shd']]) u[k].value.copy(p[s]);
      u.night.value = p.night; u.sun.value.set(-Math.sin(r) * Math.cos(e2), Math.sin(e2), Math.cos(r) * Math.cos(e2)); this.el = el; this.night = p.night;
      // 夜間以月光作主光源
      const L = this.light; L.color.setRGB(p.sun.x, p.sun.y, p.sun.z, T.SRGBColorSpace); L.intensity = p.sunI; this.dir = u.sun.value.clone(); if (p.night > .5) this.dir.set(.35, .75, -.3).normalize(); else if (this.dir.y < .06) { this.dir.y = .06; this.dir.normalize(); }
      this.hemi.intensity = .75 * p.amb + .1; const hc = p.night > .5 ? v3('#8ea6d8') : p.hor.clone().lerp(v3('#ffffff'), .45); this.hemi.color.setRGB(hc.x, hc.y, hc.z, T.SRGBColorSpace);
      const f = p.hor.clone().lerp(p.warm, .3); this.fog.color.setRGB(f.x, f.y, f.z, T.SRGBColorSpace);
      for (const k of ['sunC']) u[k].value.multiplyScalar(1 - ov * .93); const key = `${ov}|${Math.round(el / 2)}|${Math.round(rel / 6)}|${gnd}`; if (key !== this.lastKey) { this.lastKey = key; const g = v3(gnd).multiplyScalar(clamp(p.amb, .06, 1)); this.envU.gnd.value.copy(g); this.envU.sunI.value = p.night > .5 ? 0 : p.sunI * .4 * (1 - ov); const old = this.rt; this.rt = this.pm.fromScene(this.envS, .015); if (this.scene) this.scene.environment = this.rt.texture; if (old) old.dispose(); }
      else if (this.scene) this.scene.environment = this.rt.texture;
    }
    follow(p, size = 45) { const L = this.light; L.position.copy(p).addScaledVector(this.dir, 160); L.target.position.copy(p); const c = L.shadow.camera; if (c.right !== size) { c.left = c.bottom = -size; c.right = c.top = size; c.near = 10; c.far = 420; c.updateProjectionMatrix(); } }
  }

  let earth; const tl = new T.TextureLoader();
  function earthTex() { if (!earth) { earth = {}; for (const k of ['day', 'night', 'clouds', 'topo']) { const t = tl.load(EARTH[k]); t.wrapS = T.RepeatWrapping; t.anisotropy = 8; earth[k] = t; } } return earth; }

  // 巡航地景：以真實地球影像取色，再疊上程序細節
  function ground(env) {
    const e = earthTex(), u = { ...env.u, day: { value: e.day }, nit: { value: e.night }, ll: { value: new T.Vector2() }, ax: { value: new T.Vector4(1, 0, 0, 1) }, off: { value: new T.Vector2() }, far: { value: 42000 } };
    const m = new T.Mesh(new T.CircleGeometry(60000, 48).rotateX(-Math.PI / 2), new T.ShaderMaterial({ uniforms: u, vertexShader: 'varying vec3 w;void main(){vec4 p=modelMatrix*vec4(position,1.);w=p.xyz;gl_Position=projectionMatrix*viewMatrix*p;}',
      fragmentShader: `varying vec3 w;uniform sampler2D day,nit;uniform vec2 ll,off;uniform vec4 ax;uniform float far,time;uniform vec3 lit,shd;${NOISE}${SKYF}
      void main(){vec2 q=w.xz+off;float n1=fbm(q/2600.),n2=fbm(q/520.+9.);
       vec2 r=w.xz+(vec2(n1,fbm(q/2600.+40.))-.47)*9000.+(n2-.47)*1800.;vec2 g=vec2(dot(r,ax.xy),dot(r,ax.zw))*3.2;
       vec2 uv=vec2((ll.x+180.+g.x/111000./max(cos(ll.y*.01745),.2))/360.,(ll.y+90.+g.y/111000.)/180.);
       vec3 c=texture2D(day,uv,1.).rgb;float sea=smoothstep(.02,.09,c.b-max(c.r,c.g)*.98);
       vec3 land=pow(c,vec3(.72))*1.12;float fld=vn(floor(q/170.+n2*1.5)*3.1);land*=.78+.3*n2+.22*fld*step(.42,n1);land=mix(land,land*vec3(.62,.78,.55),smoothstep(.5,.62,n1)*.6);
       vec3 v=normalize(w-cameraPosition);vec2 wv=q/90.+time*.4;vec3 nr=normalize(vec3((vn(wv)-.5)*.09+(vn(q/800.)-.5)*.05,1.,(vn(wv+31.)-.5)*.09));vec3 rf=reflect(v,nr);
       float fr=pow(1.-max(-v.y,0.),4.);vec3 oc=mix(vec3(.02,.13,.25),vec3(.04,.24,.36),n1)*(.25+.75*lit)*(1.-night*.8);oc=mix(oc,skyCol(vec3(rf.x,abs(rf.y),rf.z)),fr*.65);oc+=sunC*pow(max(dot(rf,sun),0.),220.)*.9*(1.-night);
       float sh=clamp(sun.y*1.5+.25,0.05,1.);vec3 col=mix(land*mix(shd*.5,lit,sh),oc,sea);col*=1.-night*.86*(1.-sea);
       float ct=texture2D(nit,uv,1.).r;ct=smoothstep(.26,.75,ct)*(1.-sea);vec2 lq=q/70.;float lp=step(.62-ct*.35,h21(floor(lq)))*smoothstep(.42,.05,length(fract(lq)-.5));float road=smoothstep(.06,.0,abs(fract(n1*7.)-.5)*.2);
       col+=night*vec3(1.,.72,.4)*(lp*ct*2.2+ct*.18+road*ct*.5);
       float dist=length(w.xz-cameraPosition.xz);float f=1.-exp(-pow(dist/far*1.9,1.7));col=mix(col,skyCol(normalize(vec3(v.x,.012,v.z))),f);gl_FragColor=vec4(col,1.);}` }));
    m.frustumCulled = false; return { mesh: m, u };
  }

  // 積雲貼圖：四種雲團
  function puffTex() {
    const c = PLANE.canvas(512, 512), x = c.getContext('2d');
    for (let k = 0; k < 4; k++) { const ox = k % 2 * 256 + 128, oy = (k >> 1) * 256 + 128; for (let i = 0; i < 130; i++) { const a = Math.random() * 6.28, r = Math.pow(Math.random(), .7) * 74, s = 14 + Math.random() * 34 * (1 - r / 110), px = ox + Math.cos(a) * r, py = oy + Math.sin(a) * r * .72, g = x.createRadialGradient(px, py, 0, px, py, s); g.addColorStop(0, 'rgba(255,255,255,.17)'); g.addColorStop(.6, 'rgba(255,255,255,.07)'); g.addColorStop(1, 'rgba(255,255,255,0)'); x.fillStyle = g; x.fillRect(px - s, py - s, s * 2, s * 2); } }
    return new T.CanvasTexture(c);
  }
  let PT;
  // opt: n 雲朵數、range 範圍、h 高度帶、size
  function clouds(env, o) {
    PT = PT || puffTex(); const per = o.per || 11, n = o.n * per, g = new T.InstancedBufferGeometry(), p = new T.PlaneGeometry(1, 1); g.index = p.index; g.setAttribute('position', p.attributes.position); g.setAttribute('uv', p.attributes.uv);
    const a = new Float32Array(n * 4), b = new Float32Array(n * 4); let k = 0;
    for (let i = 0; i < o.n; i++) { let cx = (Math.random() - .5) * o.range, cz = (Math.random() - .5) * o.range; if (o.clear && Math.abs(cx) < o.clear) cx += Math.sign(cx || 1) * o.clear; const cy = o.h[0] + Math.random() * (o.h[1] - o.h[0]), S = o.size * (.5 + Math.random()); for (let j = 0; j < per; j++, k++) { const an = Math.random() * 6.28, r = Math.sqrt(Math.random()) * S, up = Math.random() * (1 - r / S); a.set([cx + Math.cos(an) * r * 1.3, cy + up * S * .62, cz + Math.sin(an) * r, S * (.75 + Math.random() * .7) * (1 - .3 * r / S)], k * 4); b.set([Math.floor(Math.random() * 4), Math.random() * 6.28, .35 + .65 * up + .25 * Math.random(), .65 + Math.random() * .35], k * 4); } }
    g.setAttribute('a', new T.InstancedBufferAttribute(a, 4)); g.setAttribute('b', new T.InstancedBufferAttribute(b, 4)); g.instanceCount = n;
    const u = { ...env.u, map: { value: PT }, tr: { value: 0 }, ty: { value: 0 }, rg: { value: o.range }, op: { value: o.op ?? 1 }, fz: { value: o.fade || o.range * .48 } };
    const m = new T.Mesh(g, new T.ShaderMaterial({ uniforms: u, transparent: true, depthWrite: false, vertexShader: `attribute vec4 a,b;uniform float tr,ty,rg,fz;varying vec2 v,q;varying vec3 vd;varying float br,al;
      void main(){vec3 c=a.xyz;c.z=mod(c.z-tr+rg*.5,rg)-rg*.5;c.y+=ty;vec4 mv=viewMatrix*vec4(c,1.);float s=sin(b.y),k=cos(b.y);vec2 p=position.xy;q=p*2.;p=vec2(p.x*k-p.y*s*.5,p.x*s*.5+p.y*k);mv.xy+=p*a.w*vec2(1.,.8);v=(uv+vec2(mod(b.x,2.),floor(b.x*.5)))*.5;br=b.z;float d=length(c-cameraPosition);al=b.w*smoothstep(a.w*.25,a.w*1.1,-mv.z)*(1.-smoothstep(fz*.55,fz,length(c.xz)));vd=normalize(c-cameraPosition);gl_Position=projectionMatrix*mv;}`,
      fragmentShader: `uniform sampler2D map;uniform vec3 lit,shd;uniform float op;varying vec2 v,q;varying vec3 vd;varying float br,al;${SKYF}
      void main(){float t=texture2D(map,v).a;if(t<.01)discard;vec3 r=normalize(vec3(viewMatrix[0][0],viewMatrix[1][0],viewMatrix[2][0])),up=vec3(0,1,0);float l=clamp(.5+.5*dot(normalize(r*q.x+up*(q.y+.15)-vd*.4),sun),0.,1.);vec3 c=mix(shd,lit,clamp(l*.75+br*.35,0.,1.));float bk=pow(max(dot(vd,sun),0.),10.);c+=sunC*bk*(1.-t)*.5*(1.-night);c=mix(c,mix(hor,warm,.4),.16);gl_FragColor=vec4(c,t*al*op);}` }));
    m.frustumCulled = false; m.renderOrder = o.order ?? 5; return { mesh: m, u };
  }
  // 平鋪雲海
  function deck(env) {
    const u = { ...env.u, off: { value: new T.Vector2() }, cov: { value: .5 }, op: { value: 1 } };
    const m = new T.Mesh(new T.CircleGeometry(46000, 48).rotateX(-Math.PI / 2), new T.ShaderMaterial({ uniforms: u, transparent: true, depthWrite: false, side: T.DoubleSide, vertexShader: 'varying vec3 w;void main(){vec4 p=modelMatrix*vec4(position,1.);w=p.xyz;gl_Position=projectionMatrix*viewMatrix*p;}',
      fragmentShader: `varying vec3 w;uniform vec2 off;uniform float cov,op;uniform vec3 lit,shd;${NOISE}${SKYF}
      float dn(vec2 q){return fbm(q/2400.)*.68+fbm(q/520.+5.)*.32;}
      void main(){vec2 q=w.xz+off;float d=dn(q),d2=dn(q+normalize(sun.xz+1e-3)*230.);float a=smoothstep(1.-cov,1.-cov+.2,d+.2);if(a<.01)discard;float l=clamp(.72+(d-d2)*4.2,0.,1.);vec3 c=mix(shd,lit,l*(.55+.45*smoothstep(.3,.65,d)));vec3 v=normalize(w-cameraPosition);float ds=length(w.xz-cameraPosition.xz);float f=1.-exp(-pow(ds/21000.,1.6));c=mix(c,skyCol(normalize(vec3(v.x,.015,v.z))),f);gl_FragColor=vec4(c,a*op*(1.-f*.35)*(1.-smoothstep(38000.,45500.,ds)));}` }));
    m.frustumCulled = false; m.renderOrder = 2; return { mesh: m, u };
  }
  window.SKY = { Env, ground, clouds, deck, sunAt, palette, earthTex, NOISE, SKYF, v3, clamp, lerp };
})();
