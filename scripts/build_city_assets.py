"""Build city-level assets for Nusantara 3D.

Inputs:  scripts/city_<name>.json  (Overpass OSM ways, out geom)
Outputs: assets/cities.json        (buildings + roads, compact)
         assets/street/<name>.jpg  (KartaView street photo, CC BY-SA 2.0)

OSM data  (c) OpenStreetMap contributors, ODbL
Street    (c) KartaView contributors, CC BY-SA 2.0
"""
import json, math, os, re, ssl, urllib.request, concurrent.futures

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ASSETS = os.path.join(ROOT, 'assets')
STREET = os.path.join(ASSETS, 'street')
os.makedirs(STREET, exist_ok=True)

CENTERS = {
    'jakarta': (-6.175, 106.83), 'bandung': (-6.9175, 107.61),
    'yogyakarta': (-7.8, 110.38), 'surabaya': (-7.25, 112.75),
    'semarang': (-6.97, 110.42), 'denpasar': (-8.67, 115.22),
}
LABELS = {
    'jakarta': 'Jakarta Pusat', 'bandung': 'Bandung', 'yogyakarta': 'Yogyakarta',
    'surabaya': 'Surabaya', 'semarang': 'Semarang', 'denpasar': 'Denpasar',
}
MAX_BUILDINGS = 900
MAX_ROADS = 700
KEEP_ROAD = {'primary', 'secondary', 'tertiary', 'residential', 'living_street',
             'unclassified', 'pedestrian', 'busway'}


def height_of(tags):
    h = tags.get('height', '')
    m = re.match(r'^([0-9]+(?:\.[0-9]+)?)\s*m?$', h.strip())
    if m:
        return round(float(m.group(1)))
    lv = tags.get('building:levels', '')
    m = re.match(r'^([0-9]+)', lv.strip())
    if m:
        return round(int(m.group(1)) * 3.2)
    b = tags.get('building', '')
    if b in ('church', 'cathedral', 'mosque', 'train_station', 'mall'):
        return 14
    return 8


def simplify(geom, tol=0.000025):
    """Drop near-duplicate points; cap polygon at 12 vertices."""
    out = []
    for p in geom:
        q = [round(p['lon'], 6), round(p['lat'], 6)]
        if not out or abs(q[0] - out[-1][0]) + abs(q[1] - out[-1][1]) > tol:
            out.append(q)
    if len(out) > 12:
        step = math.ceil(len(out) / 12)
        out = out[::step][:12]
    if len(out) > 2 and out[0] == out[-1]:
        out.pop()
    return out


def build_city(name, center):
    path = os.path.join(ROOT, 'scripts', 'city_%s.json' % name)
    if not os.path.exists(path):
        print('SKIP', name, 'no OSM file')
        return None
    obj = json.load(open(path))
    clat, clon = center
    buildings, roads = [], []
    for el in obj['elements']:
        g = el.get('geometry') or []
        if len(g) < 3:
            continue
        t = el.get('tags', {})
        clon0 = sum(p['lon'] for p in g) / len(g)
        clat0 = sum(p['lat'] for p in g) / len(g)
        d2 = (clat0 - clat) ** 2 + ((clon0 - clon) * math.cos(math.radians(clat))) ** 2
        if 'building' in t:
            poly = simplify(g)
            if len(poly) >= 3:
                buildings.append((d2, [round(x, 6) for p in poly for x in p], height_of(t),
                                  t.get('name', '')[:60]))
        elif t.get('highway') in KEEP_ROAD and len(g) >= 2:
            line = simplify(g, 0.00004)
            if len(line) >= 2:
                roads.append((d2, t['highway'], [round(x, 6) for p in line for x in p]))
    buildings.sort(key=lambda x: x[0])
    roads.sort(key=lambda x: x[0])
    return {
        'label': LABELS.get(name, name),
        'center': [clon, clat],
        'b': [[b[1], b[2], b[3]] for b in buildings[:MAX_BUILDINGS]],
        'r': [[r[1], r[2]] for r in roads[:MAX_ROADS]],
    }


def fetch_street(name, lat, lon):
    """KartaView photo near point — open CC BY-SA 2.0 reference imagery."""
    ctx = ssl.create_default_context()
    ctx.check_hostname = False
    ctx.verify_mode = ssl.CERT_NONE
    url = 'https://api.kartaview.org/2.0/photo/?lat=%s&lng=%s' % (lat, lon)
    try:
        req = urllib.request.Request(url, headers={'User-Agent': 'nusantara-game/1.0'})
        with urllib.request.urlopen(req, timeout=25, context=ctx) as r:
            d = json.loads(r.read())
        items = d.get('result', {}).get('data', [])
        if not items:
            return None
        for it in items:
            if it.get('visibility') != 'public':
                continue
            u = (it.get('imageProcUrl') or it.get('imageLthUrl') or '').replace('{{sizeprefix}}', 'lth')
            if not u:
                continue
            with urllib.request.urlopen(urllib.request.Request(u, headers={'User-Agent': 'nusantara-game/1.0'}),
                                        timeout=40, context=ctx) as r:
                img = r.read()
            if len(img) > 30000:
                from PIL import Image
                import io
                im = Image.open(io.BytesIO(img)).convert('RGB')
                im.thumbnail((960, 720))
                im.save(os.path.join(STREET, name + '.jpg'), 'JPEG', quality=82)
                return {'file': 'assets/street/%s.jpg' % name,
                        'lat': float(it['lat']), 'lon': float(it['lng']),
                        'id': it['id'], 'src': 'KartaView', 'license': 'CC BY-SA 2.0'}
    except Exception as e:
        print('STREET ERR', name, str(e)[:120])
    return None


def main():
    out = {'attribution': 'OSM contributors (ODbL); KartaView contributors (CC BY-SA 2.0)', 'cities': {}}
    for name, center in CENTERS.items():
        c = build_city(name, center)
        if c:
            c['street'] = fetch_street(name, center[0], center[1])
            out['cities'][name] = c
            print('CITY', name, 'buildings', len(c['b']), 'roads', len(c['r']),
                  'street', bool(c['street']))
    p = os.path.join(ASSETS, 'cities.json')
    json.dump(out, open(p, 'w'), separators=(',', ':'))
    print('WROTE', p, os.path.getsize(p), 'bytes')


if __name__ == '__main__':
    main()
