/* Eggist Agent Ball. Self-contained canvas element, no external requests for built-in skins. */
(() => {
  if (customElements.get('agent-ball')) return;
  const skins = {
    openai: 'data:image/svg+xml;base64,PHN2ZyB3aWR0aD0iNzIxIiBoZWlnaHQ9IjcyMSIgdmlld0JveD0iMCAwIDcyMSA3MjEiIGZpbGw9Im5vbmUiIHhtbG5zPSJodHRwOi8vd3d3LnczLm9yZy8yMDAwL3N2ZyI+CjxnIGNsaXAtcGF0aD0idXJsKCNjbGlwMF8xNjM3XzI5MzQpIj4KPGcgY2xpcC1wYXRoPSJ1cmwoI2NsaXAxXzE2MzdfMjkzNCkiPgo8cGF0aCBkPSJNMzA0LjI0NiAyOTQuNjExVjI0OS4wMjhDMzA0LjI0NiAyNDUuMTg5IDMwNS42ODcgMjQyLjMwOSAzMDkuMDQ0IDI0MC4zOTJMNDAwLjY5MiAxODcuNjEyQzQxMy4xNjcgMTgwLjQxNSA0MjguMDQyIDE3Ny4wNTggNDQzLjM5NCAxNzcuMDU4QzUwMC45NzEgMTc3LjA1OCA1MzcuNDQgMjIxLjY4MiA1MzcuNDQgMjY5LjE4MkM1MzcuNDQgMjcyLjU0IDUzNy40NCAyNzYuMzc5IDUzNi45NTkgMjgwLjIxOEw0NDEuOTU0IDIyNC41NThDNDM2LjE5NyAyMjEuMjAxIDQzMC40MzcgMjIxLjIwMSA0MjQuNjggMjI0LjU1OEwzMDQuMjQ2IDI5NC42MTFaTTUxOC4yNDUgNDcyLjE0NVYzNjMuMjI0QzUxOC4yNDUgMzU2LjUwNSA1MTUuMzY0IDM1MS43MDcgNTA5LjYwOCAzNDguMzQ5TDM4OS4xNzQgMjc4LjI5Nkw0MjguNTE5IDI1NS43NDNDNDMxLjg3NyAyNTMuODI2IDQzNC43NTcgMjUzLjgyNiA0MzguMTE1IDI1NS43NDNMNTI5Ljc2MiAzMDguNTIzQzU1Ni4xNTQgMzIzLjg3OSA1NzMuOTA1IDM1Ni41MDUgNTczLjkwNSAzODguMTcxQzU3My45MDUgNDI0LjYzNiA1NTIuMzE1IDQ1OC4yMjUgNTE4LjI0NSA0NzIuMTQxVjQ3Mi4xNDVaTTI3NS45MzcgMzc2LjE4MkwyMzYuNTkyIDM1My4xNTJDMjMzLjIzNSAzNTEuMjM1IDIzMS43OTQgMzQ4LjM1NCAyMzEuNzk0IDM0NC41MTVWMjM4Ljk1NkMyMzEuNzk0IDE4Ny42MTcgMjcxLjEzOSAxNDguNzQ5IDMyNC40IDE0OC43NDlDMzQ0LjU1NSAxNDguNzQ5IDM2My4yNjQgMTU1LjQ2OCAzNzkuMTAyIDE2Ny40NjNMMjg0LjU3OCAyMjIuMTY0QzI3OC44MjIgMjI1LjUyMSAyNzUuOTQyIDIzMC4zMTkgMjc1Ljk0MiAyMzcuMDM5VjM3Ni4xODZMMjc1LjkzNyAzNzYuMTgyWk0zNjAuNjI2IDQyNS4xMjJMMzA0LjI0NiAzOTMuNDU1VjMyNi4yODNMMzYwLjYyNiAyOTQuNjE2TDQxNy4wMDIgMzI2LjI4M1YzOTMuNDU1TDM2MC42MjYgNDI1LjEyMlpNMzk2Ljg1MiA1NzAuOTg5QzM3Ni42OTggNTcwLjk4OSAzNTcuOTg5IDU2NC4yNyAzNDIuMTUxIDU1Mi4yNzZMNDM2LjY3NCA0OTcuNTc0QzQ0Mi40MzEgNDk0LjIxNyA0NDUuMzExIDQ4OS40MTkgNDQ1LjMxMSA0ODIuNjk5VjM0My41NTJMNDg1LjEzOCAzNjYuNTgyQzQ4OC40OTUgMzY4LjQ5OSA0ODkuOTM2IDM3MS4zNzkgNDg5LjkzNiAzNzUuMjE5VjQ4MC43NzhDNDg5LjkzNiA1MzIuMTE3IDQ1MC4xMDkgNTcwLjk4NSAzOTYuODUyIDU3MC45ODVWNTcwLjk4OVpNMjgzLjEzNCA0NjMuOTlMMTkxLjQ4NiA0MTEuMjExQzE2NS4wOTQgMzk1Ljg1NCAxNDcuMzQzIDM2My4yMjkgMTQ3LjM0MyAzMzEuNTYyQzE0Ny4zNDMgMjk0LjYxNiAxNjkuNDE1IDI2MS41MDkgMjAzLjQ4IDI0Ny41OTNWMzU2Ljk5MUMyMDMuNDggMzYzLjcxIDIwNi4zNjEgMzY4LjUwOCAyMTIuMTE3IDM3MS44NjZMMzMyLjA3NCA0NDEuNDM3TDI5Mi43MjkgNDYzLjk5QzI4OS4zNzIgNDY1LjkwNyAyODYuNDkxIDQ2NS45MDcgMjgzLjEzNCA0NjMuOTlaTTI3Ny44NTkgNTQyLjY4QzIyMy42MzkgNTQyLjY4IDE4My44MTMgNTAxLjg5NSAxODMuODEzIDQ1MS41MTRDMTgzLjgxMyA0NDcuNjc1IDE4NC4yOTQgNDQzLjgzNiAxODQuNzcxIDQzOS45OTdMMjc5LjI5NSA0OTQuNjk4QzI4NS4wNTEgNDk4LjA1NiAyOTAuODEyIDQ5OC4wNTYgMjk2LjU2OCA0OTQuNjk4TDQxNy4wMDIgNDI1LjEyN1Y0NzAuNzFDNDE3LjAwMiA0NzQuNTQ5IDQxNS41NjIgNDc3LjQyOSA0MTIuMjA0IDQ3OS4zNDZMMzIwLjU1NyA1MzIuMTI2QzMwOC4wODEgNTM5LjMyMyAyOTMuMjA2IDU0Mi42OCAyNzcuODU0IDU0Mi42OEgyNzcuODU5Wk0zOTYuODUyIDU5OS43NzZDNDU0LjkxMSA1OTkuNzc2IDUwMy4zNyA1NTguNTEzIDUxNC40MSA1MDMuODEyQzU2OC4xNDkgNDg5Ljg5NiA2MDIuNjk2IDQzOS41MTUgNjAyLjY5NiAzODguMTc2QzYwMi42OTYgMzU0LjU4NyA1ODguMzAzIDMyMS45NjIgNTYyLjM5MiAyOTguNDVDNTY0Ljc5MSAyODguMzczIDU2Ni4yMzEgMjc4LjI5NiA1NjYuMjMxIDI2OC4yMjRDNTY2LjIzMSAxOTkuNjExIDUxMC41NzEgMTQ4LjI2NyA0NDYuMjc0IDE0OC4yNjdDNDMzLjMyMiAxNDguMjY3IDQyMC44NDYgMTUwLjE4NCA0MDguMzcgMTU0LjUwNUMzODYuNzc1IDEzMy4zOTIgMzU3LjAyNiAxMTkuOTU4IDMyNC40IDExOS45NThDMjY2LjM0MiAxMTkuOTU4IDIxNy44ODMgMTYxLjIyIDIwNi44NDMgMjE1LjkyMUMxNTMuMTA0IDIyOS44MzcgMTE4LjU1NyAyODAuMjE4IDExOC41NTcgMzMxLjU1N0MxMTguNTU3IDM2NS4xNDYgMTMyLjk1IDM5Ny43NzEgMTU4Ljg2MSA0MjEuMjgzQzE1Ni40NjIgNDMxLjM2IDE1NS4wMjIgNDQxLjQzNyAxNTUuMDIyIDQ1MS41MUMxNTUuMDIyIDUyMC4xMjMgMjEwLjY4MiA1NzEuNDY2IDI3NC45NzggNTcxLjQ2NkMyODcuOTMxIDU3MS40NjYgMzAwLjQwNyA1NjkuNTQ5IDMxMi44ODMgNTY1LjIyOEMzMzQuNDczIDU4Ni4zNDEgMzY0LjIyMiA1OTkuNzc2IDM5Ni44NTIgNTk5Ljc3NloiIGZpbGw9ImJsYWNrIi8+CjwvZz4KPC9nPgo8ZGVmcz4KPGNsaXBQYXRoIGlkPSJjbGlwMF8xNjM3XzI5MzQiPgo8cmVjdCB3aWR0aD0iNzIwIiBoZWlnaHQ9IjcyMCIgZmlsbD0id2hpdGUiIHRyYW5zZm9ybT0idHJhbnNsYXRlKDAuNjA2OTM0IDAuMDk5OTc1NikiLz4KPC9jbGlwUGF0aD4KPGNsaXBQYXRoIGlkPSJjbGlwMV8xNjM3XzI5MzQiPgo8cmVjdCB3aWR0aD0iNDg0LjEzOSIgaGVpZ2h0PSI0NzkuODE4IiBmaWxsPSJ3aGl0ZSIgdHJhbnNmb3JtPSJ0cmFuc2xhdGUoMTE4LjU1NyAxMTkuOTU4KSIvPgo8L2NsaXBQYXRoPgo8L2RlZnM+Cjwvc3ZnPgo=',
    deepseek: 'data:image/svg+xml;base64,PHN2ZyB3aWR0aD0iNzE3IiBoZWlnaHQ9IjUyOCIgaWQ9IuWbvuWxgl8xIiBkYXRhLW5hbWU9IuWbvuWxgiAxIiB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCA3MS42OSA1Mi43NiI+PGRlZnM+PHN0eWxlPi5jbHMtMXtmaWxsOiM0ZDZiZmU7fTwvc3R5bGU+PC9kZWZzPjxwYXRoIGlkPSJwYXRoIiBjbGFzcz0iY2xzLTEiIGQ9Ik01MjMuNzcsMjc2LjM0Yy0uNzYtLjM4LTEuMDguMzMtMS41My42OWE0LDQsMCwwLDAtLjQxLjQxLDUuMDcsNS4wNywwLDAsMS00LjEsMS44Nyw4LDgsMCwwLDAtNi40NiwyLjUzLDUuODIsNS44MiwwLDAsMC0zLjcyLTQuNjIsNi4zOSw2LjM5LDAsMCwxLTIuODUtMS45NCw3Ljc2LDcuNzYsMCwwLDEtLjkyLTIuMzFjLS4xNi0uNDgtLjMyLTEtLjg3LTEuMDVzLS44My40MS0xLjA3LjgyYTExLDExLDAsMCwwLTEuMjYsNS41LDExLjksMTEuOSwwLDAsMCw1LjQ5LDEwLjE0Ljc1Ljc1LDAsMCwxLC4zOSwxYy0uMjUuODQtLjU0LDEuNjUtLjc5LDIuNDktLjE3LjUzLS40MS42NS0xLC40MmExNi42MywxNi42MywwLDAsMS01LjE4LTMuNTJjLTIuNTYtMi40OC00Ljg4LTUuMjEtNy43Ni03LjM1LS42OC0uNS0xLjM2LTEtMi4wNi0xLjQxLTIuOTQtMi44Ni4zOS01LjIsMS4xNi01LjQ4cy4yOC0xLjI5LTIuMzMtMS4yOC01LC44OC04LDJhOC4yMyw4LjIzLDAsMCwxLTEuMzkuNDEsMjguNjcsMjguNjcsMCwwLDAtOC42MS0uMywxOC41NywxOC41NywwLDAsMC0xMy40NCw3LjgzYy00LDUuNDctNC45MSwxMS42Ny0zLjc2LDE4LjE1YTI3LjY4LDI3LjY4LDAsMCwwLDEwLDE2Ljg4LDI2LjgsMjYuOCwwLDAsMCwxOS4yMyw2LjM5YzQuNDMtLjI1LDkuMzYtLjg0LDE0LjkyLTUuNTVhMTMuODQsMTMuODQsMCwwLDAsNS4zMiwxLjE4LDE3LjI0LDE3LjI0LDAsMCwwLDUuMDktLjM4YzIuMi0uNDYsMi4wNS0yLjUsMS4yNS0yLjg3LTYuNDMtMy01LTEuNzgtNi4zLTIuNzcsMy4yNy0zLjg3LDguMi03Ljg5LDEwLjEzLTIwLjkyYTEyLjQ0LDEyLjQ0LDAsMCwwLDAtMi41MmMwLS41MS4xLS43MS42OC0uNzZhMTIuNTUsMTIuNTUsMCwwLDAsNC42Mi0xLjQyYzQuMTctMi4yOCw1Ljg1LTYsNi4yNS0xMC41MUExLjU3LDEuNTcsMCwwLDAsNTIzLjc3LDI3Ni4zNFptLTM2LjM0LDQwLjM3Yy02LjI0LTQuOS05LjI3LTYuNTItMTAuNTItNi40NXMtMSwxLjQxLS43LDIuMjhhOC40OSw4LjQ5LDAsMCwwLDEuMTEsMi4yMSwxLjE0LDEuMTQsMCwwLDEtLjM0LDEuOGMtMiwxLjI0LTUuNS0uNDItNS42Ni0uNWEyNi4wOCwyNi4wOCwwLDAsMS05Ljg3LTkuODgsMzAuMTUsMzAuMTUsMCwwLDEtMy44Ny0xMy4zOWMtLjA2LTEuMTUuMjgtMS41NiwxLjQyLTEuNzdhMTQuMzEsMTQuMzEsMCwwLDEsNC41Ny0uMTEsMjguNTYsMjguNTYsMCwwLDEsMTYuMzMsOC4yOSw1NC4wNiw1NC4wNiwwLDAsMSw2LjU4LDguNjMsNDEuNDYsNDEuNDYsMCwwLDAsNy40MSw4LjcxLDI0LjM2LDI0LjM2LDAsMCwwLDIuNjYsMkM0OTQuMTYsMzE4LjgyLDQ5MC4xNiwzMTguODcsNDg3LjQzLDMxNi43MVptMy0xOS4yM2EuOTIuOTIsMCwwLDEsLjkyLS45Mi44My44MywwLDAsMSwuMzIuMDYuOC44LDAsMCwxLC4zNC4yMi45LjksMCwwLDEsLjI1LjY0LjkyLjkyLDAsMCwxLTEuODMsMFptOS4yOSw0Ljc2YTUuMjcsNS4yNywwLDAsMS0xLjc3LjQ4LDMuNzUsMy43NSwwLDAsMS0yLjM4LS43NiwzLjU3LDMuNTcsMCwwLDEtMS42NS0yLjI2LDUuMTYsNS4xNiwwLDAsMSwwLTEuNzYsMiwyLDAsMCwwLS43MS0yLjE3LDMuMSwzLjEsMCwwLDAtMi4wNi0uNTksMS42MywxLjYzLDAsMCwxLS43Ni0uMjQuNzUuNzUsMCwwLDEtLjM0LTEuMDcsMy40NywzLjQ3LDAsMCwxLC41Ny0uNjIsMy45LDMuOSwwLDAsMSwzLjQzLDAsMTAsMTAsMCwwLDEsMywyLjM0LDE4LjYyLDE4LjYyLDAsMCwxLDIsMi43MywxMC45LDEwLjksMCwwLDEsMS4zMywyLjUzQzUwMC42NSwzMDEuNDcsNTAwLjQsMzAyLDQ5OS43MSwzMDIuMjRaIiB0cmFuc2Zvcm09InRyYW5zbGF0ZSgtNDUyLjgzIC0yNzEuOTEpIi8+PC9zdmc+',
    blank: ''
  };
  const states = {
    reasoning: ['思考', 4.2], ASK: ['询问', 3.6], plan: ['规划', 3.9],
    webSearch: ['搜索', 3.8], commandExecution: ['执行', 3.2], fileChange: ['改动', 3.4],
    mcpToolCall: ['工具', 4.4], collabAgentToolCall: ['协作', 4.2],
    imageGeneration: ['生成', 4], contextCompaction: ['整理', 3.8], completed: ['完成', 4.6]
  };
  const tau = 2 * Math.PI, {sin, cos, PI, min, max} = Math;
  const clamp = x => min(1, max(0, x));
  function ease(x) { x=clamp(x); return x*x*(3-2*x); }
  const ramp = (p,a,b) => ease((p-a)/(b-a));
  const pulse = (p,center,width) => ease(1-Math.abs(p-center)/width);
  function track(p, ...keys) {
    for (let i=2; i<keys.length; i+=2) {
      if (p<=keys[i]) return keys[i-1]+(keys[i+1]-keys[i-1])*ramp(p,keys[i-2],keys[i]);
    }
    return keys.at(-1);
  }
  const paths = new Map();
  function path(d) {
    if (!paths.has(d)) paths.set(d,new Path2D(d));
    return paths.get(d);
  }
  const builtins = new Map();
  function skinImage(src) {
    if (!src) return null;
    if (builtins.has(src)) return builtins.get(src);
    const img = new Image();
    img.src = src;
    if (Object.values(skins).includes(src)) builtins.set(src,img);
    return img;
  }

  // The same 300 × 216 stage is used at card and detail sizes.
  function paint(c,state,p,logo,full,partner) {
    const t=tau*p, wave=sin(t), bob=cos(t), ink='#171719';
    function group(x,y,angle,fn,sx=1,sy=sx) {
      c.save(); c.translate(x,y); c.rotate(angle); c.scale(sx,sy); fn(); c.restore();
    }
    function gradient(x1,y1,x2,y2,...colors) {
      const g=c.createLinearGradient(x1,y1,x2,y2);
      colors.forEach((color,i)=>g.addColorStop(i/(colors.length-1),color));
      return g;
    }
    const wash=(h,...colors)=>gradient(0,0,0,h,...colors);
    function shape(d,fill,stroke,w=2) {
      if (fill) { c.fillStyle=fill; c.fill(d); }
      if (stroke) { c.strokeStyle=stroke; c.lineWidth=w; c.stroke(d); }
    }
    function oval(x,y,rx,ry,fill,stroke,w) {
      const d=new Path2D(); d.ellipse(x,y,rx,ry,0,0,tau); shape(d,fill,stroke,w);
    }
    const dot=(x,y,r,...style)=>oval(x,y,r,r,...style);
    function box(x,y,w,h,r,...style) {
      const d=new Path2D(); d.roundRect(x,y,w,h,r); shape(d,...style);
    }
    function line(color,w,...xy) {
      c.beginPath(); c.moveTo(xy[0],xy[1]);
      for(let i=2;i<xy.length;i+=2)c.lineTo(xy[i],xy[i+1]);
      c.strokeStyle=color; c.lineWidth=w; c.stroke();
    }
    const floor=(x,y,rx,ry=8,alpha=.26)=>oval(x,y,rx,ry,'rgba(104,101,146,'+alpha+')');
    function star(x,y,s,color,angle=0) {
      group(x,y,angle,()=>shape(path('M0 -1 Q.13 -.14 1 0 Q.13 .14 0 1 Q-.13 .14 -1 0 Q-.13 -.14 0 -1'),color),s);
    }
    function rays(x,y,r,len,color,n=3,angle=-2.6) {
      for(let i=0;i<n;i++) {
        const a=angle+(i-(n-1)/2)*.64;
        line(color,5,x+cos(a)*r,y+sin(a)*r,x+cos(a)*(r+len),y+sin(a)*(r+len));
      }
    }
    // Gaze is expressed in eye radii. Both pupils track one target, with a slight convergence.
    function ball({x=184,y=103,scale=1,tilt=0,squash=1,gx=-.56,gy=.6,blink=.8,
                   image=logo,whole=full,shift=-6,eyesY=-14,hop=0}={}) {
      floor(x, y+82*scale,(58-hop*.9)*scale,7.5*scale,.28-hop*.006);
      const close=1-.90*pulse(p,blink,.024);
      const breath=1+.011*sin(2*t);
      group(x,y-hop,tilt,()=>{
        const shell=c.createRadialGradient(-24,-36,20,0,0,84);
        shell.addColorStop(0,'#fff'); shell.addColorStop(.84,'#fdfdfe'); shell.addColorStop(1,'#f6f6fa');
        dot(0,0,84,shell);
        if(image?.naturalWidth) {
          c.save();
          c.beginPath(); c.arc(0,0,84,0,tau); c.clip();
          const fit=whole?168:image===builtins.get(skins.openai)?174:131;
          const ratio=fit/Math.max(image.naturalWidth,image.naturalHeight);
          const w=image.naturalWidth*ratio,h=image.naturalHeight*ratio;
          c.drawImage(image,-w/2,-h/2,w,h);
          c.restore();
        }
        dot(0,0,84,null,'#c9cad1',1.7);
        for (const side of [-1,1]) {
          const ex=shift+side*38+gx*2, ey=eyesY+gy*2;
          group(ex,ey,0,()=>{
            dot(0,1,20.7,'#22223519');
            dot(0,0,20,'#fff','#cfd0d6',1.65);
            const dx=gx*8.7-side*.6,dy=gy*8.7,k=max(1,Math.hypot(dx,dy)/8.9);
            dot(dx/k,dy/k,10.3,ink);
          },1,close);
        }
      },scale/(squash*breath),scale*squash*breath);
    }

    c.lineCap='round'; c.lineJoin='round';
    switch(state) {
      case 'reasoning': {
        const look=track(p,0,-.42,.22,-.9,.42,-.9,.48,-.18,.68,-.18,.77,-.42);
        ball({x:191,gx:look,gy:-.72,tilt:.08*wave-.09,hop:1.8-1.8*bob,blink:.72});
        // A cloud inflates in stages, then the dots pass a beat along it.
        group(65,63+4*wave,.055*wave,()=>{
          dot(36,57,5.4,'#c2c2fa'); dot(21,45,8.5,'#b4b4fa');
          shape(path('M-28 32 C-64 32 -63 -14 -37 -15 C-32 -44 5 -48 17 -29 C37 -34 51 -22 49 -7 C71 10 54 32 36 32Z'),gradient(-20,-36,17,31,'#c6c6ff','#9593f4'));
          shape(path('M-30 -16 Q-26 -30 -10 -31'),null,'#eeeeff',4);
          for (let i=0;i<3;i++) {
            const up=pulse(p,.22+.18*i,.17);
            dot(-20+i*21,4-9*up,6+up,'#fff');
          }
        },.94-.04*bob);
        break;
      }
      case 'ASK': {
        const ask=pulse(p,.31,.24), lean=pulse(p,.71,.16);
        ball({x:193,tilt:-.06-.17*ask+.14*lean,gx:-.65+.68*lean,gy:-.4+.66*lean,hop:5*ask,blink:.55});
        group(69,87+3*wave-9*ask,-.09+.13*ask,()=>{
          shape(path('M-51 -19Q-51 -45 -25 -45H25Q51 -45 51 -19V13Q51 38 27 38H25L31 55Q32 60 26 57L0 38H-25Q-51 38 -51 13Z'),wash(40,'#69c9ff','#4197f6'));
          shape(path('M-43 -17 Q-43 -37 -23 -37'),null,'#b9ecff',4);
          shape(path('M-14 -14 C-13 -32 18 -31 15 -13 C14 -4 0 -4 0 5'),null,'white',9);
          dot(0,21,5.2,'white');
        },.93+.11*ask);
        rays(64,84,62,7+7*ask,'#80d7ff',2,-1.92);
        break;
      }
      case 'plan': {
        const step=track(p,0,0,.23,0,.33,1,.48,1,.57,2,.81,2,.96,0);
        ball({x:196,shift:-1,gx:-.82,gy:.17+.32*step,tilt:-.09+.055*step,blink:.87});
        floor(77,195,62,8);
        group(75,134,-.11+.018*wave,()=>{
          box(-53,-65,106,130,11,gradient(-45,-62,48,62,'#ffce74','#f69a39'));
          box(-45,-55,90,110,6,'#fffdf7');
          box(-22,-70,44,22,7,'#9799ae'); dot(0,-67,10,'#9799ae'); dot(0,-67,4,'#eeeef8');
          for(let i=0;i<3;i++) {
            const y=-27+i*31, v=ramp(p,.08+.23*i,.2+.23*i)*(1-ramp(p,.87,.98));
            box(-34,y-8,16,16,4,'#e5edf3');
            line('#b6b9cb',5,-6,y-3,31-i*4,y-3);
            line('#dcdeea',4,-6,y+6,17-i*3,y+6);
            if(v) {
              box(-34,y-8,16,16,4,'#67c270');
              c.save(); c.beginPath(); c.rect(-34,y-10,v*18,20); c.clip();
              line('white',2.9,-31,y,-27,y+4,-21,y-4); c.restore();
            }
          }
        });
        break;
      }
      case 'webSearch': {
        const dx=13*sin(t),dy=9*sin(2*t);
        ball({x:197,shift:-2,gx:-.73+dx/60,gy:.49+dy/21,tilt:.075*wave,blink:.53});
        floor(77,192,60);
        group(79+dx,122+dy,.14*wave,()=>{
          line('#545e91',19,-26,30,-57,64);
          line('#8289b5',6,-31,32,-59,62);
          dot(0,0,47,gradient(-37,-40,42,40,'#9ecbff','#527fdf','#5366b7'));
          dot(0,0,38,'#d6f4ff','#4761a7',2.3);
          // Curved meridians travel across the lens as it scans.
          c.save(); c.beginPath(); c.arc(0,0,36,0,tau); c.clip();
          for(let i=-2;i<=2;i++) {
            c.beginPath(); c.moveTo(0,-37); c.quadraticCurveTo(i*43-dx*1.35,0,0,37);
            c.strokeStyle='#81c9ef'; c.lineWidth=3; c.stroke();
          }
          oval(0,0,40,18,null,'#81c9ef',3); line('#81c9ef',3,-38,0,38,0);
          c.restore();
          shape(path('M-28 -7Q-23 -25 -6 -28'),null,'#fff',6);
          dot(24,16,4,'#fff');
        });
        break;
      }
      case 'commandExecution': {
        const beat=(.5-.5*cos(12*t))*(1-ramp(p,.62,.73)),enter=pulse(p,.84,.065);
        ball({x:191,y:104,eyesY:-19,gx:-.62+.28*sin(2*t),gy:.7,tilt:-.025+.022*sin(6*t),squash:1-.016*beat-.052*enter,blink:.74});
        floor(145,189,128,8,.28);
        box(54,176,162,15,7.5,'#adaebf');
        group(51,190,.015*beat+.041*enter,()=>{
          shape(path('M8 0 Q0 0 -3 -8 L-24 -70 Q-27 -80 -16 -80 H99 Q109 -80 113 -70 L137 -10 Q141 0 132 0Z'),gradient(0,-82,22,-1,'#e3e4eb','#b7b9c8'),'#bfc0cf',2);
          line('#fafaffb3',2,-13,-76,98,-76);
          oval(55,-40,9,10,'#fbfbff');
        });
        for(let i=0;i<3;i++) {
          const v=pulse(p,.08+i*.23,.095)+pulse(p,.84,.065);
          if(v>.08) line('#999dc7',4,45+i*17,96,45+i*17-4,96-12*v);
        }
        break;
      }
      case 'fileChange': {
        const u=track(p,0,0,.26,1,.33,1,.41,0,.67,1,.81,1,.97,0);
        const row=ramp(p,.31,.42)*(1-ramp(p,.82,.97)),lift=pulse(p,.35,.1)+pulse(p,.91,.12);
        ball({x:198,shift:-1,gx:-.91+.54*u,gy:.48+row*.4,tilt:-.05+.09*u,blink:.78});
        floor(74,195,63);
        group(72,133,-.09,()=>{
          shape(path('M-51 -53 Q-51 -64 -40 -64H19L51 -32V53 Q51 64 40 64H-40Q-51 64 -51 53Z'),wash(64,'#f8faff','#e4eafa'),'#b6c2e5',2.4);
          shape(path('M19 -64V-43Q19 -32 30 -32H51Z'),'#a9bcef');
          line('#9aade1',6,-34,-35,2,-35); line('#c2ccea',6,-34,-17,33,-17);
          for(let i=0;i<2;i++){
            const len=clamp(i?u*row:(p>.29?1-ramp(p,.84,.97):u));
            if(len) line('#56b682',6,-33,6+i*21,-33+len*57,6+i*21);
          }
          group(-33+57*u,6+row*21-14*lift+sin(t*10)*1.6,.46+.06*wave,()=>{
            shape(path('M0 0L-10 -21H10Z'),'#ffdaaa'); shape(path('M0 0L-4 -8H4Z'),ink);
            box(-10,-77,20,57,2,gradient(-10,0,10,0,'#ffad39','#ffdc73','#ffac32'));
            box(-10,-91,20,17,5,'#fa8e90'); box(-10,-79,20,10,1,'#9d9fb8');
          });
        });
        break;
      }
      case 'mcpToolCall': {
        const ratchet=track(p,0,0,.16,1,.3,1,.48,2,.6,2,.75,3,.92,3);
        const turn=ratchet%1;
        ball({x:198,shift:-1,gx:-.79,gy:.61,tilt:-.08+.12*sin(3*t),squash:1-.03*sin(PI*turn),blink:.83});
        floor(81,194,67);
        // A ratchet advances the cog by three teeth per loop.
        group(73,142,ratchet*tau/8,()=>{
          const light=-2.34-ratchet*tau/8;
          const alloy=gradient(54*cos(light),54*sin(light),-54*cos(light),-54*sin(light),'#8bd5e1','#42aebe','#338092');
          for(let i=0;i<8;i++) group(0,0,i*PI/4,()=>box(-9,-53,18,24,4,alloy));
          dot(0,0,41,alloy); dot(0,0,29,'#d1f1f4'); dot(0,0,21,'#67bbcb');
        });
        group(73,142,.23+.30*sin(3*t-1.1),()=>{
          box(-10,-92,20,94,9,gradient(-10,0,10,0,'#a9adc4','#e0e3f0','#9b9db4'));
          box(-4,-82,8,38,4,'#9b9fb9');
          shape(path('M-10 -70Q-37 -88 -11 -110V-92L0 -85L11 -92V-110Q37 -88 10 -70Z'),'#b9bbd0');
          dot(0,0,17,'#898fa9'); dot(0,0,10,'#ebedf7');
        });
        break;
      }
      case 'collabAgentToolCall': {
        const send=pulse(p,.21,.16),reply=pulse(p,.7,.16);
        ball({x:198,y:111,scale:.93,shift:-7,gx:-.79,gy:.17-.69*reply,hop:8*send,tilt:-.08*send,blink:.49});
        ball({x:83,y:132,scale:.73,shift:9,gx:.72,gy:-.28-.44*send,hop:9*reply,tilt:.09*reply,blink:.94,
              image:partner,whole:false});
        const toLeft=p<.5, pos=ramp(p% .5,.07,.43);
        const x=toLeft?185-107*pos:78+107*pos;
        const y=toLeft?29+16*pos:45-16*pos;
        group(x,y-13*sin(PI*pos),.1*wave,()=>{
          const color=toLeft?'#9c94f4':'#64c5ef';
          box(-30,-18,60,36,14,color);
          shape(path(toLeft?'M8 14L19 25L20 14Z':'M-8 14L-19 25L-20 14Z'),color);
          for(let i=-1;i<=1;i++) dot(12*i,0,3.6,'white');
        },.82+.18*sin(PI*pos));
        break;
      }
      case 'imageGeneration': {
        const reveal=track(p,0,.08,.08,.08,.68,1,.89,1,1,.08);
        ball({x:198,shift:-1,gx:-.92+.49*reveal,gy:.45,tilt:.08*wave,blink:.81});
        floor(73,195,66);
        group(71,142,-.09,()=>{
          box(-61,-51,122,102,10,'#fff','#cbc8e6',2.5);
          const frame=new Path2D(); frame.roundRect(-53,-43,106,83,5);
          shape(frame,'#ecebf9');
          c.save(); c.clip(frame);
          const x=-53+106*reveal;
          c.beginPath(); c.rect(-53,-43,106*reveal,84); c.clip();
          box(-53,-43,106,83,0,gradient(0,-43,0,28,'#71beff','#d6efff'));
          dot(25,-19,13,'#ffdc69');
          shape(path('M-60 22L-22 -18Q-18 -22 -14 -17L47 43H-60Z'),'#589c91');
          shape(path('M-59 8Q-39 -7 -12 15T58 10V54H-59Z'),'#9ce493');
          shape(path('M-60 40L18 2Q28 -3 34 2L58 21V52H-60Z'),'#52bb86');
          c.restore();
          if(reveal<1) line('#ab87ef',3,x,-41,x,38);
          star(x,-31+9*sin(2*t),14+3*wave,'#9864eb',.12*wave);
        });
        star(45,64,17+3*wave,'#ffc149',.18*wave);
        star(71,43,9-2*wave,'#ffa650');
        break;
      }
      case 'contextCompaction': {
        const pack=track(p,0,0,.14,0,.46,1,.78,1,1,0);
        ball({x:200,shift:0,gx:-.67,gy:.05+.78*pack,tilt:-.09+.18*pack,squash:1-.045*pulse(p,.48,.09),blink:.74});
        floor(80,195,65);
        box(20,121,119,72,9,'#e48d2d'); box(20,110,52,33,6,'#e48d2d');
        for(let i=0;i<3;i++){
          const h=pack*67, settling=5*pulse(p,.46+i*.03,.05);
          group(73+(i-1)*10*(1-pack),67+i*26+h*(1-i*.23)+settling,(i-1)*.13*(1-pack),()=>{
            box(-46,-32,92,64,6,['#bbc8ff','#d9ddfc','#fffdfa'][i],'#abb1d9',1.6);
            line(i===2?'#afb1c6':'#fff',5,-33,-19,14,-19);
            line('#dcdfeb',4,-33,-5,31,-5);
          });
        }
        group(79,193,0,()=>{
          shape(path('M-60 -7L-65 -50Q-66 -59 -56 -59H56Q66 -59 65 -50L60 -7Q59 1 50 1H-50Q-59 1 -60 -7Z'),gradient(0,-58,0,0,'#ffd571','#ffa331'));
          box(-16,-44,32,8,4,'#cb7d2b');
        },1,1+.06*pulse(p,.54,.1));
        break;
      }
      case 'completed': {
        const jump=clamp((p-.08)/.21),hop=4*jump*(1-jump)*13;
        const squash=1-.07*pulse(p,.08,.065)-.08*pulse(p,.29,.052);
        ball({gx:-.65,gy:.68,tilt:-.06*sin(PI*jump),hop,squash,blink:.72});
        floor(72,196,58,10);
        group(72,163+3*pulse(p,.3,.055),0,()=>{
          shape(path('M-50 -21 Q-50 -30 -40 -32 L10 -42 Q16 -44 24 -40 L45 -29 Q50 -27 50 -20 V20 Q50 29 42 30 L-12 40Q-18 41 -24 38L-45 27Q-50 24 -50 17Z'),gradient(-35,-40,40,32,'#ffda76','#ffaf43'));
          shape(path('M-48 -28 Q-50 -26 -50 -20V20Q-50 25 -44 28L-23 38Q-20 40 -17 40V-8Q-17 -13 -12 -14Z'),gradient(-50,0,-17,0,'#e89439','#f3a342'));
          shape(path('M-17 -8Q-17 -13 -11 -14L48 -25Q50 -24 50 -19V21Q50 28 42 30L-12 40Q-17 41 -17 36Z'),gradient(-14,0,50,31,'#ffb747','#ffc85b'));
          shape(path('M-23 -36L-3 -40L27 -24L7 -20Z'),'#fff0d0');
          shape(path('M7 -20L27 -24V-9Q27 -6 24 -6L10 -3Q7 -3 7 -6Z'),'#ffe0ac');
          group(28,14,-.17,()=>{
            box(-16,-11,32,22,3,'#fff3e3'); line('#bdb5b9',3.7,-10,-4,10,-4); line('#bdb5b9',3.7,-10,4,2,4);
          });
        });
        const pop=pulse(p,.36,.095);
        group(64,99-3*wave-3*pop,0,()=>{
          dot(0,0,25,'#68bf49');
          line('white',7,-11,0,-3,8,12,-8);
          rays(0,0,37,10+4*pop,'#b3d953',3,-2.64);
        },1+.13*pop-.18*pulse(p,.26,.075));
        for(let i=0;i<8;i++) {
          const a=-2.8+i*.38,u=clamp((p-.3)/.38);
          if(u>0 && u<1){
            const x=64+cos(a)*u*80,y=96+sin(a)*u*152+111*u*u;
            if(x>5 && x<139) group(x,y,t*3+i,()=>box(-2,-4,4,8,2,['#ffc03b','#85cb55','#afa1ff'][i%3]),sin(PI*u));
          }
        }
        break;
      }
    }
  }

  const reduce = matchMedia('(prefers-reduced-motion: reduce)');
  const visible = new IntersectionObserver(entries => {
    for (const e of entries) {
      e.target.inView=e.isIntersecting;
      e.target.sync();
    }
  });
  class AgentBall extends HTMLElement {
    static states = states;
    static skins = skins;
    static observedAttributes = ['state','skin','src','whole','partner','paused','speed','motion'];
    constructor() {
      super();
      const root=this.attachShadow({mode:'open'});
      root.innerHTML='<style>:host{display:inline-block;width:140px;aspect-ratio:25/18;vertical-align:middle}canvas{display:block;width:100%;height:100%}</style><canvas></canvas>';
      this.canvas=root.querySelector('canvas');
      this.ctx=this.canvas.getContext('2d');
      this.resize=new ResizeObserver(()=>this.draw());
      this.phase=reduce.matches ? .605 : 0;
      this.sync=this.sync.bind(this);
      this.draw=this.draw.bind(this);
      this.tick=this.tick.bind(this);
    }
    get state() {
      const value=this.getAttribute('state');
      return Object.hasOwn(states,value)?value:'reasoning';
    }
    set state(value) { this.setAttribute('state',value); }
    connectedCallback() {
      this.setAttribute('role','img');
      visible.observe(this);
      this.resize.observe(this);
      reduce.addEventListener('change',this.sync);
      this.load();
      this.sync();
    }
    disconnectedCallback() {
      visible.unobserve(this);
      this.resize.disconnect();
      reduce.removeEventListener('change',this.sync);
      this.inView=false;
      this.sync();
    }
    attributeChangedCallback(name,old,value) {
      if (old===value || !this.isConnected) return;
      if (name==='state') this.phase=this.still ? .605 : 0;
      if (['skin','src','partner'].includes(name)) this.load();
      this.sync();
    }
    get still() {
      return this.hasAttribute('paused') || (reduce.matches && this.getAttribute('motion')!=='allow');
    }
    load() {
      const source=k=>Object.hasOwn(skins,k)?skins[k]:null;
      const main=this.getAttribute('src') || (source(this.getAttribute('skin')) ?? skins.openai);
      const other=this.getAttribute('partner') || (main===skins.deepseek?'openai':'deepseek');
      this.logo=skinImage(main);
      this.peer=skinImage(source(other)??other);
      for (const img of [this.logo,this.peer]) {
        if(img && !img.complete) img.addEventListener('load',this.draw,{once:true});
      }
    }
    draw() {
      if (!this.isConnected) return;
      const w=Math.min(1800,Math.round(this.clientWidth*Math.max(2,devicePixelRatio||1)));
      if(!w)return;
      const h=Math.round(w*.72);
      if(w!==this.canvas.width || h!==this.canvas.height) { this.canvas.width=w; this.canvas.height=h; }
      const ctx=this.ctx;
      ctx.setTransform(w/300,0,0,h/216,0,0);
      ctx.clearRect(0,0,300,216);
      paint(ctx,this.state,this.phase,this.logo,this.hasAttribute('whole'),this.peer);
    }
    sync() {
      cancelAnimationFrame(this.frame);
      this.last=null;
      if(!this.isConnected)return;
      this.setAttribute('aria-label',states[this.state][0]);
      this.draw();
      if(this.inView && !this.still) this.frame=requestAnimationFrame(this.tick);
    }
    tick(now) {
      if(this.last===null) this.last=now;
      const delta=now-this.last;
      if(delta>=31) {
        const rate=Math.max(.1,Math.min(4,Number(this.getAttribute('speed'))||1));
        this.phase=(this.phase+Math.min(100,delta)*rate/(states[this.state][1]*1000))%1;
        this.last=now;
        this.draw();
      }
      this.frame=requestAnimationFrame(this.tick);
    }
  }
  customElements.define('agent-ball',AgentBall);
})();
