(() => {
  const key = 'futraiz-welcome-pending';
  let pending = location.hash === '#boas-vindas';
  try {
    pending = pending || sessionStorage.getItem(key) === '1';
    sessionStorage.removeItem(key);
  } catch {}

  if (location.hash === '#boas-vindas') {
    history.replaceState(history.state, '', location.pathname + location.search);
  }

  // Truncate the icosahedron at one third of each edge: 12 pentagons, 20 hexagons.
  function spinBall(canvas, reduced) {
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const vertices = [], faces = [];
    const phi = (1 + Math.sqrt(5)) / 2;
    for (const a of [-1, 1]) for (const b of [-phi, phi]) {
      vertices.push([0,a,b], [a,b,0], [b,0,a]);
    }
    const dot = (a,b) => a.reduce((sum,x,i) => sum+x*b[i],0);
    const cross = ([x,y,z],[u,v,w]) => [y*w-z*v,z*u-x*w,x*v-y*u];
    const unit = v => v.map(x => x/Math.hypot(...v));
    const cut = (a,b) => unit(a.map((x,i) => 2*x+b[i]));
    for (const [i,a] of vertices.entries()) {
      const near = vertices.filter(b => b!==a && dot(a,b)>0);
      const u = cross(a,near[0]), v = cross(a,u);
      const angle = p => Math.atan2(dot(p,v),dot(p,u));
      near.sort((b,c) => angle(b)-angle(c));
      faces.push(near.map(b => cut(a,b)));
      near.forEach((b,j) => {
        const c = near[(j+1)%5];
        if (i<vertices.indexOf(b) && i<vertices.indexOf(c))
          faces.push([cut(a,b),cut(b,a),cut(b,c),cut(c,b),cut(c,a),cut(a,c)]);
      });
    }
    ctx.translate(160,160);
    ctx.scale(155,155);
    const shade = ctx.createRadialGradient(-.36,-.45,.04,0,0,1);
    shade.addColorStop(0,'#ffffff55');
    shade.addColorStop(.48,'#a78bfa08');
    shade.addColorStop(.93,'#26095699');
    shade.addColorStop(1,'#dcceffbb');
    const start = performance.now();
    function draw(now) {
      if (!canvas.isConnected) return;
      const t = (now-start)/1000;
      const a = .55 + 4*t - .7*t*t, b = .42 + t*.65;
      function rotate([x,y,z]) {
        const r = x*Math.cos(a)-z*Math.sin(a);
        const d = x*Math.sin(a)+z*Math.cos(a);
        return [r,y*Math.cos(b)-d*Math.sin(b),y*Math.sin(b)+d*Math.cos(b)];
      }
      ctx.clearRect(-1.04,-1.04,2.08,2.08);
      ctx.lineWidth = .013;
      ctx.lineJoin = 'round';
      for (const face of faces) {
        const points = face.map(rotate);
        const normal = unit([0,1,2].map(i => points.reduce((s,p) => s+p[i],0)));
        if (normal[2] <= 0) continue;
        ctx.beginPath();
        points.forEach(([x,y]) => ctx.lineTo(x,y));
        ctx.closePath();
        ctx.fillStyle = face.length===5 ? '#27104e' : '#faf6ff';
        ctx.strokeStyle = '#77619c';
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = shade;
        ctx.fill();
      }
      if (!reduced && t<2) requestAnimationFrame(draw);
    }
    draw(start);
  }

  function showWelcome() {
    if (document.querySelector('.fr-intro')) return;
    const panel = document.createElement('dialog');
    panel.className = 'fr-intro';
    panel.setAttribute('aria-label', 'Seja muito bem-vindo ao Fut Raiz!');
    panel.innerHTML = `
      <div class="fr-particles" aria-hidden="true"></div>
      <div class="fr-welcome" aria-hidden="true">
        <canvas width="320" height="320" class="fr-ball"></canvas>
        <span class="fr-kicker">
          <i>SEJA</i><i>MUITO</i><i>BEM-VINDO</i><i>AO</i>
        </span>
        <strong class="fr-title"><i>FUT</i><i>RAIZ</i></strong>
      </div>
      <div class="fr-light" aria-hidden="true"></div>`;
    document.body.append(panel);

    const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
    for (const word of panel.querySelectorAll('.fr-title i')) {
      const text = word.textContent;
      word.replaceChildren();
      for (let depth = 12; depth >= 0; depth--) {
        const layer = document.createElement('b');
        layer.textContent = text;
        layer.style.transform = `translate3d(0,${depth/190}em,${-depth/70}em)`;
        if (depth) layer.style.color = 'hsl(261 62% ' + (67-depth*3) + '%)';
        word.append(layer);
      }
    }
    const particles = panel.querySelector('.fr-particles');
    for (let i = 0; i < (reduced ? 0 : 34); i++) {
      const particle = document.createElement('i');
      particle.style.setProperty('--x', `${(Math.random() - .5) * 120}vw`);
      particle.style.setProperty('--y', `${(Math.random() - .5) * 100}vh`);
      particle.style.setProperty('--size', `${Math.random() * 5 + 2}px`);
      particle.style.setProperty('--delay', `${Math.random() * .65}s`);
      particle.style.setProperty('--duration', `${Math.random() * 1.2 + 1.2}s`);
      particles.append(particle);
    }

    panel.addEventListener('close', () => panel.remove());
    panel.showModal();

    const close = () => {
      if (panel.open) panel.close();
      panel.remove();
    };
    panel.addEventListener('click', close);
    setTimeout(close, 2000);
    spinBall(panel.querySelector('.fr-ball'), reduced);
  }

  window.showWelcome = showWelcome;
  if (pending) showWelcome();
})();
