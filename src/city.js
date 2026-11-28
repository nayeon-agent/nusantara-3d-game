/* Nusantara 3D — city mode extension.
 * Adds OSM buildings + roads, street-level puzzle, pedestrians/cars.
 * Wrapped in IIFE, exposes window.NusaCity. No edits to core game vars.
 */
(function () {
  'use strict';
  var THREE = window.THREE;
  var api = window.NusaCity = {};
  var cityScene = null, cityData = null;
  var buildingsRoot, roadsRoot, actorsRoot, propsRoot;
  var pedestrians = [], cars = [], trash = [];
  var selectedCity = null;
  var puzzle = { open: false, answer: null, score: 0, round: 0, pinX: 0.5, pinY: 0.5 };
  window.__puzzleDebug = puzzle;
  var CITY_LABELS = { jakarta:'Jakarta Pusat', bandung:'Bandung', yogyakarta:'Yogyakarta',
    surabaya:'Surabaya', semarang:'Semarang', denpasar:'Denpasar' };

  function el(id) { return document.getElementById(id); }
  var centerLat = -6.2, centerLon = 106.8;
  function wx(lon) { return (lon - centerLon) * 111320 * Math.cos(centerLat * Math.PI/180); }
  function wz(lat) { return (lat - centerLat) * 111320; }
  function centerOf(c) { return { lon: c.center[0], lat: c.center[1] }; }

  api.available = function () { return !!cityData; };
  api.cities = function () { return cityData ? Object.keys(cityData.cities) : []; };

  api.init = function (data) {
    cityData = data;
    buildPanel();
    api.puzzleNext();
  };

  function buildPanel() {
    if (el('city-panel')) return;
    var p = document.createElement('div');
    p.id = 'city-panel';
    p.className = 'panel';
    p.innerHTML =
      '<b>KOTA</b> <span id="city-name" class="dim">pilih kota</span>' +
      '<select id="city-sel"><option value="">— pilih kota —</option></select>' +
      '<button id="city-enter">Masuk Kota</button>' +
      '<button id="city-exit">Keluar</button>' +
      '<div class="dim" id="city-info">Gedung & jalan dari OpenStreetMap. Foto jalan dari KartaView.</div>';
    var toolbar = el('toolbar');
    toolbar.parentNode.insertBefore(p, toolbar);
    var sel = el('city-sel');
    api.cities().forEach(function (n) {
      var o = document.createElement('option');
      o.value = n; o.textContent = CITY_LABELS[n] || n; sel.appendChild(o);
    });
    sel.addEventListener('change', function () { selectedCity = sel.value; });
    el('city-enter').addEventListener('click', function () {
      if (selectedCity) api.enter(selectedCity);
    });
    el('city-exit').addEventListener('click', function () { api.exit(); });
    buildPuzzlePanel();
  }

  function buildPuzzlePanel() {
    var p = document.createElement('div');
    p.id = 'puzzle-panel';
    p.className = 'panel';
    p.innerHTML =
      '<b>TEBAK LOKASI</b> <span id="puz-score" class="dim">0/0</span>' +
      '<div id="puz-photo"></div>' +
      '<div id="puz-mapwrap"><canvas id="puz-map" width="320" height="170"></canvas><div id="puz-pin"></div></div>' +
      '<button id="puz-guess">Tebak di sini</button>' +
      '<button id="puz-next">Foto berikut</button>';
    el('hud').appendChild(p);
    var map = el('puz-mapwrap');
    map.addEventListener('click', function (e) {
      var r = map.getBoundingClientRect();
      puzzle.pinX = (e.clientX - r.left) / r.width;
      puzzle.pinY = (e.clientY - r.top) / r.height;
      el('puz-pin').style.left = (puzzle.pinX * 100) + '%';
      el('puz-pin').style.top = (puzzle.pinY * 100) + '%';
    });
    el('puz-guess').addEventListener('click', guess);
    el('puz-next').addEventListener('click', function () { api.puzzleNext(); });
  }

  function makeScene(city) {
    var s = new THREE.Scene();
    s.background = new THREE.Color(0x9dc9e8);
    s.fog = new THREE.FogExp2(0x9dc9e8, 0.0006);
    centerLat = city.center[1]; centerLon = city.center[0];
    var cam = new THREE.PerspectiveCamera(60, innerWidth / innerHeight, 0.5, 5000);
    var ren = new THREE.WebGLRenderer({ antialias: true });
    var amb = new THREE.AmbientLight(0xffffff, 0.75);
    s.add(amb);
    var sun = new THREE.DirectionalLight(0xffffff, 0.9);
    sun.position.set(120, 200, 80); s.add(sun);
    // ground
    var ground = new THREE.Mesh(new THREE.PlaneGeometry(6000, 6000),
      new THREE.MeshLambertMaterial({ color: 0x8fa886 }));
    ground.rotation.x = -Math.PI / 2; ground.position.y = -0.2; s.add(ground);
    buildingsRoot = new THREE.Group(); s.add(buildingsRoot);
    roadsRoot = new THREE.Group(); s.add(roadsRoot);
    actorsRoot = new THREE.Group(); s.add(actorsRoot);
    propsRoot = new THREE.Group(); s.add(propsRoot);
    return { scene:s, camera:cam, renderer:ren, sun:sun, ground:ground, player:null, keys:{}, time:8 };
  }

  function boxGeo(w, h, d) { return new THREE.BoxGeometry(w, h, d); }

  function buildWorld(city) {
    // roads first (flat strips)
    var matRoad = new THREE.MeshLambertMaterial({ color: 0x4a5058 });
    var matMajor = new THREE.MeshLambertMaterial({ color: 0x5a6068 });
    city.r.forEach(function (r) {
      var pts = [];
      for (var i = 0; i < r[1].length; i += 2) pts.push([r[1][i], r[1][i+1]]);
      var major = (r[0] === 'primary' || r[0] === 'secondary' || r[0] === 'busway');
      var width = major ? 9 : 5;
      for (var j = 0; j < pts.length - 1; j++) {
        var a = pts[j], b = pts[j+1];
        var x1 = wx(a[0]), z1 = wz(a[1]), x2 = wx(b[0]), z2 = wz(b[1]);
        var dx = x2 - x1, dz = z2 - z1;
        var len = Math.hypot(dx, dz);
        if (len < 0.5 || len > 500) continue;
        var seg = new THREE.Mesh(boxGeo(width, 0.12, len + 1), major ? matMajor : matRoad);
        seg.position.set((x1+x2)/2, 0.05, (z1+z2)/2);
        seg.rotation.y = Math.atan2(dx, dz);
        roadsRoot.add(seg);
      }
    });
    // buildings extruded from OSM polygons
    var mats = [0xb8a894, 0xc9b6a0, 0x9fb0a6, 0xd2c3b0, 0xaeb8c4].map(function (c) {
      return new THREE.MeshLambertMaterial({ color: c });
    });
    var shapeMat = new THREE.MeshLambertMaterial({ color: 0xded2bd, side: THREE.DoubleSide });
    city.b.forEach(function (b, idx) {
      var pts = [];
      for (var i = 0; i < b[0].length; i += 2) pts.push([b[0][i], b[0][i+1]]);
      if (pts.length < 3) return;
      var xs = pts.map(function (p) { return wx(p[0]); });
      var zs = pts.map(function (p) { return wz(p[1]); });
      var minx = Math.min.apply(null, xs), maxx = Math.max.apply(null, xs);
      var minz = Math.min.apply(null, zs), maxz = Math.max.apply(null, zs);
      var bw = maxx - minx, bd = maxz - minz;
      if (bw < 2 || bd < 2 || bw > 400 || bd > 400) return;
      var h = Math.max(3, Math.min(80, b[1] || 8));
      var box = new THREE.Mesh(boxGeo(bw, h, bd), mats[idx % mats.length]);
      box.position.set((minx+maxx)/2, h/2, (minz+maxz)/2);
      buildingsRoot.add(box);
      // windows as thin strips for tall buildings
      if (h > 20 && idx % 3 === 0) {
        var win = new THREE.Mesh(boxGeo(bw * 0.9, h * 0.5, 0.2),
          new THREE.MeshBasicMaterial({ color: 0x41566b }));
        win.position.set((minx+maxx)/2, h * 0.55, maxz + 0.15);
        buildingsRoot.add(win);
      }
    });
    // minimarket (biru) near city center
    var mm = new THREE.Mesh(boxGeo(24, 7, 16), new THREE.MeshLambertMaterial({ color: 0x2f6fc4 }));
    mm.position.set(60, 3.5, 40); buildingsRoot.add(mm);
    var sign = new THREE.Mesh(boxGeo(20, 2, 0.4), new THREE.MeshBasicMaterial({ color: 0xffd93b }));
    sign.position.set(60, 5.5, 48.3); buildingsRoot.add(sign);
    // support pillars under minimarket + canopy so nothing floats
    [[51,34],[69,34],[51,46],[69,46]].forEach(function (pt) {
      var leg = new THREE.Mesh(boxGeo(1.6, 7, 1.6), new THREE.MeshLambertMaterial({ color: 0xcccccc }));
      leg.position.set(pt[0], 3.5, pt[1]); buildingsRoot.add(leg);
    });
    // pedestrians
    var pedColors = [0xffd166, 0xef476f, 0x06d6a0, 0x118ab2, 0xf78c6b];
    for (var i = 0; i < 30; i++) {
      var g = new THREE.Group();
      var body = new THREE.Mesh(boxGeo(1.6, 4, 1.2),
        new THREE.MeshLambertMaterial({ color: pedColors[i % pedColors.length] }));
      body.position.y = 2; g.add(body);
      var head = new THREE.Mesh(new THREE.SphereGeometry(0.9, 8, 8),
        new THREE.MeshLambertMaterial({ color: 0xd9a066 }));
      head.position.y = 5; g.add(head);
      g.position.set((Math.random()-0.5)*500, 0, (Math.random()-0.5)*500);
      actorsRoot.add(g);
      pedestrians.push({ mesh:g, angle:Math.random()*Math.PI*2, speed:1.5+Math.random()*2 });
    }
    // cars
    var carColors = [0xe63946, 0x457b9d, 0xf4a261, 0x2a9d8f, 0x8d99ae];
    for (var k = 0; k < 14; k++) {
      var car = new THREE.Group();
      var chassis = new THREE.Mesh(boxGeo(4.5, 2, 8),
        new THREE.MeshLambertMaterial({ color: carColors[k % carColors.length] }));
      chassis.position.y = 1.6; car.add(chassis);
      var cab = new THREE.Mesh(boxGeo(4, 2.2, 4),
        new THREE.MeshLambertMaterial({ color: 0x22303c }));
      cab.position.set(0, 3.4, -0.5); car.add(cab);
      car.position.set((Math.random()-0.5)*600, 0, (Math.random()-0.5)*600);
      actorsRoot.add(car);
      cars.push({ mesh:car, angle:Math.random()*Math.PI*2, speed:8+Math.random()*8 });
    }
    // trash piles (sim city cleanliness)
    for (var t = 0; t < 12; t++) {
      var pile = new THREE.Mesh(new THREE.DodecahedronGeometry(1.6, 0),
        new THREE.MeshLambertMaterial({ color: 0x7a6a4f }));
      pile.position.set((Math.random()-0.5)*500, 0.8, (Math.random()-0.5)*500);
      propsRoot.add(pile);
      trash.push({ mesh:pile, life: 60 + Math.random()*60 });
    }
    // player avatar
    var player = new THREE.Group();
    var torso = new THREE.Mesh(boxGeo(2.4, 5, 1.6), new THREE.MeshLambertMaterial({ color: 0xff3d6e }));
    torso.position.y = 3; player.add(torso);
    var ph = new THREE.Mesh(new THREE.SphereGeometry(1.1, 10, 10),
      new THREE.MeshLambertMaterial({ color: 0xf0c8a0 }));
    ph.position.y = 6.2; player.add(ph);
    player.position.set(0, 0, 0);
    sAdd(actorsRoot, player);
    return player;
  }
  function sAdd(group, obj) { group.add(obj); }

  function animateActors(dt) {
    pedestrians.forEach(function (p) {
      p.angle += (Math.random()-0.5) * 0.6 * dt;
      p.mesh.position.x += Math.sin(p.angle) * p.speed * dt;
      p.mesh.position.z += Math.cos(p.angle) * p.speed * dt;
      p.mesh.rotation.y = -p.angle;
      if (Math.abs(p.mesh.position.x) > 600 || Math.abs(p.mesh.position.z) > 600) {
        p.mesh.position.set((Math.random()-0.5)*400, 0, (Math.random()-0.5)*400);
      }
    });
    cars.forEach(function (c) {
      c.mesh.position.x += Math.sin(c.angle) * c.speed * dt;
      c.mesh.position.z += Math.cos(c.angle) * c.speed * dt;
      c.mesh.rotation.y = -c.angle;
      if (Math.abs(c.mesh.position.x) > 700 || Math.abs(c.mesh.position.z) > 700) {
        c.mesh.position.set((Math.random()-0.5)*500, 0, (Math.random()-0.5)*500);
        c.angle = Math.random()*Math.PI*2;
      }
    });
    trash.forEach(function (t) {
      t.life -= dt;
      if (t.life < 0) { t.mesh.position.y = Math.max(0, t.mesh.position.y - dt*2); }
    });
  }

  function updateCity(dt, keys) {
    if (!cityScene) return;
    var p = cityScene.player;
    var speed = keys.shift ? 55 : 28;
    if (keys.w) p.position.z -= speed * dt;
    if (keys.s) p.position.z += speed * dt;
    if (keys.a) p.position.x -= speed * dt;
    if (keys.d) p.position.x += speed * dt;
    p.position.x = Math.max(-900, Math.min(900, p.position.x));
    p.position.z = Math.max(-900, Math.min(900, p.position.z));
    var cam = cityScene.camera;
    cam.position.lerp(new THREE.Vector3(p.position.x, 90, p.position.z + 110), Math.min(1, dt*2));
    cam.lookAt(p.position.x, 4, p.position.z - 20);
    animateActors(dt);
    cityScene.time = (cityScene.time + dt * 0.15) % 24;
    var day = cityScene.time > 5 && cityScene.time < 18;
    cityScene.sun.intensity = day ? 0.9 : 0.18;
    cityScene.scene.background.setHex(day ? 0x9dc9e8 : 0x152238);
    cityScene.scene.fog.color.setHex(day ? 0x9dc9e8 : 0x152238);
    cityScene.renderer.render(cityScene.scene, cityScene.camera);
    if (el('city-info')) {
      el('city-info').textContent = el('city-name').textContent + ' · ' +
        (day ? 'Siang' : 'Malam') + ' · ' + Math.floor(cityScene.time) + ':00' +
        ' · ' + pedestrians.length + ' orang · ' + cars.length + ' mobil · ' + trash.length + ' tumpukan sampah';
    }
  }

  api.enter = function (name) {
    var city = cityData && cityData.cities[name];
    if (!city) return;
    if (!cityScene) cityScene = makeScene(city);
    else { centerLat = city.center[1]; centerLon = city.center[0]; }
    // clear dynamic roots but keep ground/lights
    [buildingsRoot, roadsRoot, actorsRoot, propsRoot].forEach(function (root) {
      if (root) while (root.children.length) root.remove(root.children[0]);
    });
    pedestrians = []; cars = []; trash = [];
    cityScene.player = buildWorld(city);
    el('city-name').textContent = CITY_LABELS[name] || name;
    el('scene').style.display = 'none';
    if (!el('city-canvas')) {
      var c = document.createElement('canvas');
      c.id = 'city-canvas'; document.body.insertBefore(c, document.body.firstChild);
      cityScene.renderer.domElement = c;
      c.addEventListener('click', function () {});
    }
    cityScene.renderer = new THREE.WebGLRenderer({ canvas: el('city-canvas'), antialias: true });
    cityScene.renderer.setSize(innerWidth, innerHeight);
    cityScene.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    el('city-panel').classList.add('active');
    el('city-mode-hint').textContent = 'KOTA: WASD jalan · Shift lari · Esc keluar';
  };

  api.exit = function () {
    cityScene = null;
    el('scene').style.display = '';
    if (el('city-canvas')) el('city-canvas').style.display = 'none';
    el('city-panel').classList.remove('active');
    if (el('city-mode-hint')) el('city-mode-hint').textContent = '';
  };

  api.active = function () { return !!cityScene; };
  api.tick = updateCity;

  // Puzzle — photo KartaView, pilih kota di mini-peta
  var PUZZLE_CITIES = ['jakarta','bandung','yogyakarta','surabaya','denpasar','jakarta','bandung','yogyakarta'];
  var miniMap = null;
  function drawMiniMap() {
    var c = el('puz-map');
    if (!c.getContext) return;
    var ctx = c.getContext('2d');
    c.width = 320; c.height = 170;
    ctx.fillStyle = '#1b3a52'; ctx.fillRect(0,0,320,170);
    // simplified island shapes as blobs
    ctx.fillStyle = '#4f7a52';
    var blobs = [[20,55,26,16],[54,42,20,14],[80,52,18,12],[96,68,22,10],[120,84,28,12],
                 [150,102,18,10],[172,118,14,9],[192,130,12,8]];
    blobs.forEach(function (b) { ctx.beginPath(); ctx.ellipse(b[0],b[1],b[2],b[3],0.3,0,7); ctx.fill(); });
    ctx.fillStyle = '#fff'; ctx.font='11px sans-serif';
    ctx.fillText('SUMATRA', 25, 30); ctx.fillText('JAWA', 110, 100);
    ctx.fillText('SULAWESI', 190, 90); ctx.fillText('PAPUA', 270, 70);
    var spots = { jakarta:[128,100], bandung:[140,105], yogyakarta:[165,116],
      surabaya:[190,125], denpasar:[200,138] };
    Object.keys(spots).forEach(function (k) {
      ctx.fillStyle = '#ffd93b'; ctx.beginPath();
      ctx.arc(spots[k][0], spots[k][1], 3, 0, 7); ctx.fill();
    });
    miniMap = spots;
  }
  api.puzzleNext = function () {
    var i = puzzle.round % PUZZLE_CITIES.length;
    var name = PUZZLE_CITIES[i];
    puzzle.answer = name;
    var c = cityData && cityData.cities[name];
    var photo = c && c.street;
    var holder = el('puz-photo');
    holder.innerHTML = photo
      ? '<img src="' + photo.file + '" alt="Foto jalan ' + (CITY_LABELS[name]||name) + '">'
      : '<div class="dim">Foto jalan tidak tersedia untuk ' + (CITY_LABELS[name]||name) + '</div>';
    if (!miniMap) drawMiniMap();
    puzzle.pinX = 0.5; puzzle.pinY = 0.5;
    el('puz-pin').style.left='50%'; el('puz-pin').style.top='50%';
    el('puz-score').textContent = puzzle.score + '/' + puzzle.round;
  };
  function guess() {
    if (!puzzle.answer) return;
    if (!miniMap) drawMiniMap();
    var spots = miniMap || {};
    var s = spots[puzzle.answer];
    if (!s) return;
    var tx = s[0]/320, ty = s[1]/170;
    var dist = Math.hypot(puzzle.pinX - tx, puzzle.pinY - ty);
    var pts = dist < 0.06 ? 3 : dist < 0.15 ? 2 : dist < 0.3 ? 1 : 0;
    puzzle.score += pts;
    puzzle.round++;
    var msg = pts === 3 ? 'Tepat!' : pts === 2 ? 'Dekat!' : pts === 1 ? 'Lumayan' : 'Meleset — ' + (CITY_LABELS[puzzle.answer]||puzzle.answer);
    el('puz-score').textContent = puzzle.score + '/' + puzzle.round + ' · ' + msg;
  }
})();
