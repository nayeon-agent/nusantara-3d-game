/* Nusantara 3D — browser simulation. All terrain from open data (AWS Terrain Tiles / SRTM). */
(function () {
  'use strict';

  var BBOX, META, W, H, elevGrid, provGrid, landGrid;
  var WORLD_W = 460, VEXAG = 0.011;
  var scene, camera, renderer, terrain, water, player, sun, ambient;
  var mode = 'explore', camMode = 0;
  var clock = new THREE.Clock();
  var keys = {};
  var state = {
    lon: 106.8456, lat: -6.2088, heading: 0, speed: 0,
    simHour: 6, weather: 'Cerah', tick: 0, focus: 0
  };
  var CITIES = [
    ['Jakarta', 106.8456, -6.2088], ['Surabaya', 112.7521, -7.2575],
    ['Bandung', 107.6098, -6.9175], ['Medan', 98.6722, 3.5952],
    ['Semarang', 110.4203, -6.9667], ['Makassar', 119.4424, -5.1407],
    ['Denpasar', 115.2167, -8.6705], ['Palembang', 104.7571, -2.9909],
    ['Yogyakarta', 110.3644, -7.8014], ['Manado', 124.8421, 1.4747],
    ['Banda Aceh', 95.3222, 5.5483], ['Jayapura', 140.7027, -2.5335],
    ['Ambon', 128.2896, -3.6546], ['Kupang', 123.6547, -10.1785]
  ];

  function mercY(lat) { return Math.log(Math.tan(Math.PI / 4 + lat * Math.PI / 360)); }
  function invMercY(m) { return Math.atan(Math.sinh(m)) * 180 / Math.PI; }
  function uOf(lon) { return (lon - BBOX.lon_min) / (BBOX.lon_max - BBOX.lon_min); }
  function vOf(lat) {
    var a = mercY(BBOX.lat_max), b = mercY(BBOX.lat_min);
    return (a - mercY(lat)) / (a - b);
  }
  function lonOf(u) { return BBOX.lon_min + u * (BBOX.lon_max - BBOX.lon_min); }
  function latOf(v) { return invMercY(mercY(BBOX.lat_max) - v * (mercY(BBOX.lat_max) - mercY(BBOX.lat_min))); }
  function worldX(u) { return (u - 0.5) * WORLD_W; }
  function worldZ(v) { return (v - 0.5) * WORLD_W * (H / W); }
  function gridAt(u, v, grid) {
    var x = Math.max(0, Math.min(W - 1, Math.round(u * (W - 1))));
    var y = Math.max(0, Math.min(H - 1, Math.round(v * (H - 1))));
    return grid[y * W + x];
  }
  function elevAt(u, v) { return gridAt(u, v, elevGrid); }
  function heightY(e) { return Math.max(-6, e * VEXAG); }

  function loadImage(src, cb) {
    var img = new Image();
    img.onload = function () { cb(null, img); };
    img.onerror = function () { cb(new Error('Gagal memuat ' + src)); };
    img.src = src;
  }
  function pixels(img) {
    var c = document.createElement('canvas');
    c.width = img.width; c.height = img.height;
    var ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(img, 0, 0);
    return ctx.getImageData(0, 0, img.width, img.height).data;
  }

  function terrainColor(e, pid, land, u, v) {
    var c = new THREE.Color();
    if (mode === 'climate') {
      var lat = latOf(v);
      if (Math.abs(lat) < 7) c.setHSL(0.02 + (e > 400 ? 0.03 : 0), 0.75, e > 900 ? 0.42 : 0.55);
      else c.setHSL(0.55 - Math.min(0.35, Math.abs(lat) / 30), 0.45, e > 900 ? 0.35 : 0.48);
      if (!land) c.setRGB(0.05, 0.18, 0.32);
    } else if (mode === 'economy' && pid) {
      var p = META.provinces[pid - 1];
      var s = (p && p.stats && p.stats.eco) || 50;
      c.setHSL(0.33 * (s / 100), 0.65, 0.35 + 0.2 * (s / 100));
      if (!land) c.setRGB(0.045, 0.13, 0.24);
    } else if (!land || e < 0) {
      var d = Math.min(1, -e / 4000);
      c.setRGB(0.06 + 0.05 * (1 - d), 0.22 + 0.18 * (1 - d), 0.38 + 0.2 * (1 - d));
    } else if (e > 1800) c.setRGB(0.54, 0.52, 0.50);
    else if (e > 900) c.setRGB(0.42, 0.46, 0.34);
    else if (e > 200) c.setRGB(0.28, 0.45, 0.27);
    else c.setRGB(0.20, 0.40, 0.27);
    return c;
  }

  function recolor() {
    var geo = terrain.geometry;
    var colors = geo.attributes.color.array;
    var uv = geo.attributes.uv.array;
    for (var i = 0, j = 0; i < uv.length; i += 2, j += 3) {
      var u = uv[i], v = 1 - uv[i + 1];
      var e = elevAt(u, v), pid = gridAt(u, v, provGrid), land = gridAt(u, v, landGrid) > 0;
      var c = terrainColor(e, pid, land, u, v);
      colors[j] = c.r; colors[j + 1] = c.g; colors[j + 2] = c.b;
    }
    geo.attributes.color.needsUpdate = true;
  }

  function buildTerrain() {
    var segX = 300, segZ = Math.round(segX * H / W);
    var geo = new THREE.PlaneGeometry(WORLD_W, WORLD_W * H / W, segX, segZ);
    geo.rotateX(-Math.PI / 2);
    var pos = geo.attributes.position;
    for (var i = 0; i < pos.count; i++) {
      var u = pos.getX(i) / WORLD_W + 0.5;
      var v = pos.getZ(i) / (WORLD_W * H / W) + 0.5;
      pos.setY(i, heightY(elevAt(u, v)));
    }
    pos.needsUpdate = true;
    geo.computeVertexNormals();
    geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(pos.count * 3), 3));
    terrain = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ vertexColors: true }));
    scene.add(terrain);
    recolor();

    water = new THREE.Mesh(
      new THREE.PlaneGeometry(WORLD_W, WORLD_W * H / W),
      new THREE.MeshPhongMaterial({ color: 0x2a78b8, transparent: true, opacity: 0.55, shininess: 90 })
    );
    water.rotation.x = -Math.PI / 2;
    water.position.y = 0.15;
    scene.add(water);

    var cityMat = new THREE.MeshBasicMaterial({ color: 0xffd479 });
    CITIES.forEach(function (city) {
      var u = uOf(city[2]), v = vOf(city[1]);
      var m = new THREE.Mesh(new THREE.SphereGeometry(0.75, 8, 8), cityMat);
      m.position.set(worldX(u), heightY(elevAt(u, v)) + 1.6, worldZ(v));
      scene.add(m);
    });
  }

  function initMeta() {
    META.provinces.forEach(function (p) {
      p.stats = {
        eco: 30 + (p.population / 100000) % 60,
        hap: 55 + (p.id * 13) % 40,
        infra: 25 + (p.areaKm2 / 1500) % 70
      };
    });
  }

  function setupPlayer() {
    player = new THREE.Group();
    var arrow = new THREE.Mesh(
      new THREE.ConeGeometry(1.5, 4.5, 6),
      new THREE.MeshBasicMaterial({ color: 0xff5566 })
    );
    arrow.rotation.x = Math.PI / 2;
    arrow.position.z = -1;
    player.add(arrow);
    var ring = new THREE.Mesh(
      new THREE.RingGeometry(2.2, 2.8, 24),
      new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.DoubleSide, transparent: true, opacity: 0.6 })
    );
    ring.rotation.x = -Math.PI / 2;
    player.add(ring);
    scene.add(player);
  }

  function updatePlayer(dt) {
    var da = (keys['a'] || keys['arrowleft'] ? 1 : 0) - (keys['d'] || keys['arrowright'] ? 1 : 0);
    var dw = (keys['w'] || keys['arrowup'] ? 1 : 0) - (keys['s'] || keys['arrowdown'] ? 1 : 0);
    var turn = da * 1.4 * dt;
    state.heading += turn;
    state.speed = dw ? (keys['shift'] ? 14 : 6) : 0;
    if (dw) {
      state.lon += Math.sin(state.heading) * state.speed * dt / (Math.cos(state.lat * Math.PI / 180) * 1.15);
      state.lat += Math.cos(state.heading) * state.speed * dt / 1.15;
      state.lon = Math.max(BBOX.lon_min, Math.min(BBOX.lon_max, state.lon));
      state.lat = Math.max(BBOX.lat_min, Math.min(BBOX.lat_max, state.lat));
    }
    var u = uOf(state.lon), v = vOf(state.lat);
    player.position.set(worldX(u), heightY(elevAt(u, v)) + 2.2, worldZ(v));
    player.rotation.y = -state.heading;

    var pid = gridAt(u, v, provGrid);
    if (pid !== state.focus) {
      state.focus = pid;
      var p = META.provinces[pid - 1];
      document.getElementById('p-name').textContent = p ? p.name : 'Laut / di luarwilayah';
      document.getElementById('p-pop').textContent = p ? p.population.toLocaleString('id-ID') : '—';
      document.getElementById('p-area').textContent = p ? p.areaKm2.toLocaleString('id-ID') + ' km²' : '—';
      document.getElementById('p-peak').textContent = p ? p.peakM + ' m' : '—';
      if (p) {
        document.getElementById('b-eco').style.width = Math.round(p.stats.eco) + '%';
        document.getElementById('b-hap').style.width = Math.round(p.stats.hap) + '%';
        document.getElementById('b-infra').style.width = Math.round(p.stats.infra) + '%';
      }
    }
    document.getElementById('s-loc').textContent = META.provinces[pid - 1]
      ? META.provinces[pid - 1].name : 'Laut lepas';
    document.getElementById('s-coord').textContent = state.lat.toFixed(2) + ', ' + state.lon.toFixed(2);
    document.getElementById('s-elev').textContent = Math.round(elevAt(u, v)) + ' m';
    document.getElementById('s-time').textContent =
      String(Math.floor(state.simHour)).padStart(2, '0') + ':' +
      String(Math.floor((state.simHour % 1) * 60)).padStart(2, '0');
    document.getElementById('s-weather').textContent = state.weather;
  }

  function updateCamera(dt) {
    if (camMode === 0) {
      var u = uOf(state.lon), v = vOf(state.lat);
      var target = new THREE.Vector3(worldX(u), heightY(elevAt(u, v)), worldZ(v));
      var off = new THREE.Vector3(0, 62, 78);
      camera.position.lerp(target.clone().add(off), Math.min(1, dt * 2));
      camera.lookAt(target);
    } else if (camMode === 1) {
      var u2 = uOf(state.lon), v2 = vOf(state.lat);
      var target2 = new THREE.Vector3(worldX(u2), heightY(elevAt(u2, v2)), worldZ(v2));
      camera.position.lerp(target2.clone().add(new THREE.Vector3(0, 150, 1)), Math.min(1, dt * 2));
      camera.lookAt(target2);
    } else {
      var u3 = uOf(state.lon), v3 = vOf(state.lat);
      var target3 = new THREE.Vector3(worldX(u3), heightY(elevAt(u3, v3)), worldZ(v3));
      var dir = new THREE.Vector3(Math.sin(state.heading), 0, Math.cos(state.heading)).multiplyScalar(-4);
      camera.position.lerp(target3.clone().add(dir).add(new THREE.Vector3(0, 3.5, 0)), Math.min(1, dt * 3));
      camera.lookAt(target3.clone().add(new THREE.Vector3(Math.sin(state.heading) * 10, 2, Math.cos(state.heading) * 10)));
    }
  }

  function simulate(dt) {
    state.simHour = (state.simHour + dt * 0.25) % 24;
    var day = state.simHour > 5 && state.simHour < 18;
    var t = Math.max(0, Math.sin((state.simHour - 6) / 12 * Math.PI));
    sun.position.set(Math.cos(state.simHour / 24 * Math.PI * 2) * 260, 70 + t * 210, 100);
    sun.intensity = 0.25 + t * 0.85;
    ambient.intensity = 0.35 + t * 0.3;
    renderer.setClearColor(day ? 0x8fc4ea : 0x0a1526);
    water.material.color.setHex(day ? 0x2a78b8 : 0x16324d);
    state.tick += dt;
    if (state.tick > 14) {
      state.tick = 0;
      state.weather = ['Cerah', 'Berawan', 'Hujan ringan', 'Cerah'][Math.floor(Math.random() * 4)];
      META.provinces.forEach(function (p) {
        p.stats.eco = Math.max(5, Math.min(95, p.stats.eco + (Math.random() - 0.5) * 2));
        p.stats.hap = Math.max(5, Math.min(95, p.stats.hap + (Math.random() - 0.5) * 1.5));
        p.stats.infra = Math.max(5, Math.min(95, p.stats.infra + (Math.random() - 0.5)));
      });
      if (mode === 'economy') recolor();
    }
  }

  function onKey(e) {
    var k = e.key.toLowerCase();
    keys[k] = e.type === 'keydown';
    if (k === 'escape' && window.NusaCity && window.NusaCity.active()) { window.NusaCity.exit(); return; }
    if (window.NusaCity && window.NusaCity.active()) return;
    if (k === '1') setMode('explore');
    if (k === '2') setMode('economy');
    if (k === '3') setMode('climate');
    if (k === 'c') cycleCamera();
  }
  function setMode(m) {
    mode = m;
    document.getElementById('s-mode').textContent =
      m === 'explore' ? 'Jelajah' : m === 'economy' ? 'Ekonomi' : 'Iklim';
    document.querySelectorAll('#toolbar button[data-mode]').forEach(function (b) {
      b.classList.toggle('on', b.dataset.mode === m);
    });
    recolor();
  }
  function cycleCamera() {
    camMode = (camMode + 1) % 3;
    document.getElementById('btn-camera').textContent =
      'Kamera: ' + ['Orbit', 'Satelit', 'FPE'][camMode];
  }

  function onClick(e) {
    var rect = renderer.domElement.getBoundingClientRect();
    var mouse = new THREE.Vector2(
      (e.clientX - rect.left) / rect.width * 2 - 1,
      -(e.clientY - rect.top) / rect.height * 2 + 1
    );
    var ray = new THREE.Raycaster();
    ray.setFromCamera(mouse, camera);
    var hit = ray.intersectObject(terrain)[0];
    if (hit && hit.uv) {
      var u = hit.uv.x, v = 1 - hit.uv.y;
      state.lon = lonOf(u); state.lat = latOf(v);
    }
  }

  function animate() {
    requestAnimationFrame(animate);
    var dt = Math.min(clock.getDelta(), 0.1);
    if (window.NusaCity && window.NusaCity.active()) {
      window.NusaCity.tick(dt, keys);
      return;
    }
    updatePlayer(dt);
    updateCamera(dt);
    simulate(dt);
    renderer.render(scene, camera);
    document.getElementById('fps').textContent = Math.round(1 / Math.max(dt, 0.001)) + ' FPS';
  }

  function start() {
    scene = new THREE.Scene();
    scene.fog = new THREE.FogExp2(0x8fc4ea, 0.0016);
    camera = new THREE.PerspectiveCamera(55, innerWidth / innerHeight, 0.5, 3000);
    camera.position.set(0, 90, 110);
    renderer = new THREE.WebGLRenderer({ canvas: document.getElementById('scene'), antialias: true });
    renderer.setSize(innerWidth, innerHeight);
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    ambient = new THREE.AmbientLight(0xffffff, 0.5);
    scene.add(ambient);
    sun = new THREE.DirectionalLight(0xffffff, 0.9);
    scene.add(sun);
    buildTerrain();
    setupPlayer();
    addEventListener('resize', function () {
      camera.aspect = innerWidth / innerHeight;
      camera.updateProjectionMatrix();
      renderer.setSize(innerWidth, innerHeight);
    });
    addEventListener('keydown', onKey);
    addEventListener('keyup', onKey);
    renderer.domElement.addEventListener('click', onClick);
    document.querySelectorAll('#toolbar button[data-mode]').forEach(function (b) {
      b.addEventListener('click', function () { setMode(b.dataset.mode); });
    });
    document.getElementById('btn-camera').addEventListener('click', cycleCamera);
    var load = document.getElementById('loading');
    load.style.opacity = '0';
    setTimeout(function () { load.style.display = 'none'; }, 650);
    animate();
  }

  function fail(err) {
    document.getElementById('loading').innerHTML =
      '<div class="box">Gagal memuat aset: ' + err.message + '</div>';
    console.error(err);
  }

  fetch('assets/provinces.json')
    .then(function (r) { return r.json(); })
    .then(function (meta) {
      META = meta; BBOX = meta.bbox; W = meta.size[0]; H = meta.size[1];
      initMeta();
      fetch('assets/cities.json').then(function (r) { return r.json(); })
        .then(function (cd) { if (window.NusaCity) window.NusaCity.init(cd); })
        .catch(function () {});
      loadImage('assets/heightmap.png', function (e1, himg) {
        if (e1) return fail(e1);
        loadImage('assets/provmap.png', function (e2, pimg) {
          if (e2) return fail(e2);
          loadImage('assets/landmask.png', function (e3, limg) {
            if (e3) return fail(e3);
            try {
              var hp = pixels(himg), pp = pixels(pimg), lp = pixels(limg);
              elevGrid = new Float32Array(W * H);
              provGrid = new Uint8Array(W * H);
              landGrid = new Uint8Array(W * H);
              for (var i = 0; i < W * H; i++) {
                elevGrid[i] = (hp[i * 4] * 256 + hp[i * 4 + 1] + hp[i * 4 + 2] / 256) - 32768;
                provGrid[i] = pp[i * 4];
                landGrid[i] = lp[i * 4];
              }
              start();
            } catch (err) { fail(err); }
          });
        });
      });
    })
    .catch(fail);
})();
