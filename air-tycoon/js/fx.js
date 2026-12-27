// 電影級後製：泛光、光束、鏡頭光暈、調色；以及雨雪粒子。
(function () {
  const T = THREE;
  class Post {
    constructor(r) {
      this.r = r; this.on = true; this.cam = new T.OrthographicCamera(-1, 1, 1, -1, 0, 1); this.q = new T.Mesh(new T.PlaneGeometry(2, 2)); this.q.frustumCulled = false; this.s = new T.Scene(); this.s.add(this.q); const vs = 'varying vec2 v;void main(){v=uv;gl_Position=vec4(position.xy,0.,1.);}', M = (u, f) => new T.ShaderMaterial({ uniforms: u, vertexShader: vs, fragmentShader: 'varying vec2 v;' + f, depthTest: false, depthWrite: false, toneMapped: false });
      this.mB = M({ t: { value: null }, px: { value: new T.Vector2() } }, 'uniform sampler2D t;uniform vec2 px;void main(){vec3 c=vec3(0.);for(int i=0;i<4;i++){vec2 o=vec2(i<2?-1.:1.,mod(float(i),2.)<1.?-1.:1.)*px;c+=min(texture2D(t,v+o).rgb,vec3(3.));}c*=.25;float l=max(c.r,max(c.g,c.b));gl_FragColor=vec4(c*smoothstep(.86,1.12,l),1.);}');
      this.mG = M({ t: { value: null }, d: { value: new T.Vector2() } }, 'uniform sampler2D t;uniform vec2 d;void main(){vec3 c=texture2D(t,v).rgb*.227;c+=(texture2D(t,v+d*1.385).rgb+texture2D(t,v-d*1.385).rgb)*.316;c+=(texture2D(t,v+d*3.231).rgb+texture2D(t,v-d*3.231).rgb)*.0703;gl_FragColor=vec4(c,1.);}');
      this.mC = M({ t: { value: null }, b1: { value: null }, b2: { value: null }, sun: { value: new T.Vector3() }, asp: { value: 1 }, tm: { value: 0 }, k: { value: new T.Vector4(.55, .16, 0, 0) } }, `uniform sampler2D t,b1,b2;uniform vec3 sun;uniform float asp,tm;uniform vec4 k;
        float gh(vec2 p,vec2 c,float r){return smoothstep(r,r*.55,length((p-c)*vec2(asp,1.)));}
        void main(){vec2 q=v-.5;vec2 ca=q*dot(q,q)*.006;vec3 c=vec3(texture2D(t,v+ca).r,texture2D(t,v).g,texture2D(t,v-ca).b);c+=(texture2D(b1,v).rgb*.55+texture2D(b2,v).rgb*.75)*k.x;
        if(sun.z>0.){vec2 d=(sun.xy-v)/14.;vec2 p=v;float w=1.,s=0.;vec3 a=vec3(0.);for(int i=0;i<14;i++){p+=d;a+=texture2D(b1,p).rgb*w;w*=.92;}float occ=clamp(max(texture2D(b2,sun.xy).r,texture2D(b2,sun.xy).g)*1.6,0.,1.)*sun.z;c+=a/14.*.55*sun.z;
         vec2 ax=vec2(.5)-sun.xy;c+=occ*(vec3(.12,.2,.3)*gh(v,sun.xy+ax*1.35,.05)+vec3(.24,.16,.08)*gh(v,sun.xy+ax*1.7,.028)+vec3(.08,.16,.13)*gh(v,sun.xy+ax*2.25,.1)+vec3(.16,.1,.2)*gh(v,sun.xy+ax*.55,.02));c+=occ*vec3(1.,.8,.55)*exp(-abs(v.y-sun.y)*190.)*exp(-abs(v.x-sun.x)*4.)*.28;}
        float l=dot(c,vec3(.3,.59,.11));c=mix(vec3(l),c,1.08);c=mix(c,c*c*(3.-2.*c),.2);c+=mix(vec3(-.006,.0,.014),vec3(.012,.004,-.01),smoothstep(.1,.8,l));c*=1.-dot(q,q)*k.y*2.2;c=mix(c,vec3(.72,.78,.86),k.z);
        c+=(fract(sin(dot(gl_FragCoord.xy+tm,vec2(12.99,78.23)))*43758.5)-.5)*.018;gl_FragColor=vec4(c,1.);}`);
    }
    size(w, h, dpr) { const W = Math.max(2, Math.round(w * dpr)), H = Math.max(2, Math.round(h * dpr)); if (this.W === W && this.H === H) return; this.W = W; this.H = H; for (const k of ['a', 'b', 'c', 'd', 'e']) this[k] && this[k].dispose(); this.a = new T.WebGLRenderTarget(W, H, { type: T.HalfFloatType, samples: 4 }); this.a.isXRRenderTarget = true; this.a.texture.colorSpace = T.SRGBColorSpace; const mk = n => new T.WebGLRenderTarget(Math.max(1, W >> n), Math.max(1, H >> n), { type: T.HalfFloatType, depthBuffer: false }); this.b = mk(2); this.c = mk(2); this.d = mk(4); this.e = mk(4); }
    pass(m, rt) { this.q.material = m; this.r.setRenderTarget(rt); this.r.render(this.s, this.cam); }
    render(scene, cam, o = {}) {
      const r = this.r; if (!this.on) { r.setRenderTarget(null); r.render(scene, cam); return; } r.setRenderTarget(this.a); r.clear(); r.render(scene, cam); const sh = r.shadowMap.autoUpdate; r.shadowMap.autoUpdate = false;
      this.mB.uniforms.t.value = this.a.texture; this.mB.uniforms.px.value.set(1.2 / this.W, 1.2 / this.H); this.pass(this.mB, this.b); const g = this.mG.uniforms, bl = (s, d, x, y) => { g.t.value = s.texture; g.d.value.set(x, y); this.pass(this.mG, d); }; bl(this.b, this.c, 1 / this.b.width, 0); bl(this.c, this.b, 0, 1 / this.b.height); bl(this.b, this.d, 2 / this.b.width, 0); bl(this.d, this.e, 0, 1.4 / this.d.height); bl(this.e, this.d, 1.6 / this.d.width, 0);
      const u = this.mC.uniforms; u.t.value = this.a.texture; u.b1.value = this.b.texture; u.b2.value = this.d.texture; u.asp.value = this.W / this.H; u.tm.value = performance.now() % 1000; u.k.value.set(o.bloom ?? .42, o.vig ?? .16, o.flash || 0, 0);
      if (o.sun && !o.noSun) { const p = o.sun.clone().multiplyScalar(5000).add(cam.position), f = new T.Vector3(); cam.getWorldDirection(f); const fr = f.dot(o.sun); p.project(cam); const x = (p.x + 1) / 2, y = (p.y + 1) / 2, e = Math.max(0, 1 - Math.max(0, Math.abs(x - .5) - .5, Math.abs(y - .5) - .5) * 3); u.sun.value.set(x, y, fr > .1 ? e * (o.sunK ?? 1) : 0); } else u.sun.value.set(0, 0, 0);
      this.pass(this.mC, null); r.shadowMap.autoUpdate = sh;
    }
  }
  // 雨雪：以相機為中心循環的粒子
  function precip(kind) {
    const snow = kind === 'snow', n = snow ? 1300 : 1500, a = new Float32Array(n * 4).map(() => Math.random()), p = new T.PlaneGeometry(1, 1), g = new T.InstancedBufferGeometry(), B = snow ? '44.' : '40.'; g.index = p.index; g.setAttribute('position', p.attributes.position); g.setAttribute('uv', p.attributes.uv); g.setAttribute('a', new T.InstancedBufferAttribute(a, 4)); g.instanceCount = n;
    const u = { tm: { value: 0 }, vel: { value: new T.Vector3(0, -1, 0) }, cp: { value: new T.Vector3() }, lit: { value: .8 }, px: { value: 1 } };
    const m = new T.ShaderMaterial({ uniforms: u, transparent: true, depthWrite: false, side: T.DoubleSide, vertexShader: `attribute vec4 a;uniform float tm;uniform vec3 vel,cp;varying float al;varying vec2 q;void main(){q=uv;vec3 p=a.xyz*${B}+vel*tm*(.8+a.w*.4);${snow ? 'p.x+=sin(tm*1.3+a.w*40.)*.8;' : ''}p=mod(p-cp,${B})-${B}*.5+cp;vec4 v=viewMatrix*vec4(p,1.);float d=-v.z;${snow ? 'v.xy+=position.xy*(.05+a.w*.06)*(1.+d*.03);' : 'vec3 k=(viewMatrix*vec4(vel,0.)).xyz;vec2 dr=normalize(k.xy+vec2(0.,-.001)),sd=vec2(-dr.y,dr.x);v.xyz+=normalize(k)*position.y*(.7+a.w*.6);v.xy+=sd*position.x*(.009+d*.0016);'}al=smoothstep(1.,4.,d)*(1.-smoothstep(13.,20.,d));gl_Position=projectionMatrix*v;}`, fragmentShader: `varying float al;varying vec2 q;uniform float lit;void main(){float a=al*${snow ? 'smoothstep(1.,.2,length(q-.5)*2.)*.9' : 'smoothstep(.5,.1,abs(q.x-.5))*smoothstep(0.,.5,q.y)*smoothstep(1.,.8,q.y)*.42'};gl_FragColor=vec4(vec3(.88,.93,.98)*lit,a);}` }), o = new T.Mesh(g, m); o.frustumCulled = false; o.renderOrder = 9; return { mesh: o, u };
  }
  window.FX = { Post, precip };
})();
