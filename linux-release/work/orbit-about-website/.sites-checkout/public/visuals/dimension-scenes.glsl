// Orbit Dimension — original analytic environments (GLES 2 / WebGL 1).
// One fullscreen pass, no input artwork, textures, frame history, or simulated audio.
// Camera travels in a 3072-unit periodic coordinate system; all station spacing
// divides that period. Optional DIMENSION_WORLD (0–4), DIMENSION_FROM/TO
// or DIMENSION_OBSIDIAN specialize the same uniform contract at compile time.
// Bright thin geometry and a separate local halo are drawn
// in linear-light radiance, then exposed and converted to SDR once at the output.
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif

uniform vec2 uResolution;
uniform float uTime;
uniform float uTravel;
uniform float uMode;   // 0: Obsidian, 1: Prism
uniform float uFrom;
uniform float uTo;
uniform float uBlend;
uniform float uBass;
uniform float uMid;
uniform float uTreble;
uniform float uRms;
uniform float uOnset;
uniform float uIntensity;
uniform float uSeed;
uniform float uQuality; // 0: low, 1: balanced, 2: high
uniform float uPalette; // 0: original, 1: theme, 2: cyan/violet, 3: warm
uniform float uExposure; // 1: fullscreen; reduced for the opt-in ambient underlay
uniform vec3 uAccent;

#if defined(DIMENSION_OBSIDIAN)
#define NEEDS_OBSIDIAN 1
#define NEEDS_WORLD(n) 0
#elif defined(DIMENSION_WORLD)
#define NEEDS_OBSIDIAN 0
#define NEEDS_WORLD(n) ((DIMENSION_WORLD) == (n))
#elif defined(DIMENSION_FROM) && defined(DIMENSION_TO)
#define NEEDS_OBSIDIAN 0
#define NEEDS_WORLD(n) (((DIMENSION_FROM) == (n)) || ((DIMENSION_TO) == (n)))
#else
#define NEEDS_OBSIDIAN 1
#define NEEDS_WORLD(n) 1
#endif

const float PI = 3.141592653589793;
const float TAU = 6.283185307179586;
// Reduce trigonometric arguments explicitly. This avoids mobile/desktop
// range-reduction seams near long-running coordinate and phase boundaries.
float sinPeriodic(float a) { return sin(a - TAU * floor(a / TAU + .5)); }
float cosPeriodic(float a) { return cos(a - TAU * floor(a / TAU + .5)); }
vec2 sinPeriodic(vec2 a) { return sin(a - TAU * floor(a / TAU + .5)); }
vec2 cosPeriodic(vec2 a) { return cos(a - TAU * floor(a / TAU + .5)); }
vec3 cosPeriodic(vec3 a) { return cos(a - TAU * floor(a / TAU + .5)); }


// These periodic helpers keep local space and long-running phase bounded.
float wrappedTime() { return mod(uTime, 3072.); }
float wrappedTravel() { return mod(uTravel, 3072.); }
float spacePhase(float z) {
    float cycle = fract(z / 3072. + .5) - .5;
    return cycle * TAU;
}
float timePhase() { return spacePhase(wrappedTime()); }

vec2 rotate2(vec2 p, float a) {
    float c = cosPeriodic(a);
    float s = sinPeriodic(a);
    return vec2(c * p.x - s * p.y, s * p.x + c * p.y);
}

vec3 rotateY(vec3 p, float a) {
    vec2 xz = rotate2(p.xz, a);
    return vec3(xz.x, p.y, xz.y);
}

vec3 rotateX(vec3 p, float a) {
    return vec3(p.x, rotate2(p.yz, a));
}

float hash21(vec2 p) {
    vec3 s = fract(vec3(p.xyx) * vec3(.1031, .11369, .13787));
    s += dot(s, s.yzx + 11.7);
    return fract((s.x + s.y) * s.z);
}

float seedValue() {
    return hash21(vec2(uSeed * .173 + .29, uSeed * .371 + .47));
}

float bass() { return clamp(uBass * uIntensity, 0.0, 1.25); }
float mid() { return clamp(uMid * uIntensity, 0.0, 1.25); }
float treble() { return clamp(uTreble * uIntensity, 0.0, 1.25); }
float energy() { return clamp(uRms * uIntensity, 0.0, 1.25); }
float onset() { return clamp(uOnset * uIntensity, 0.0, 1.0); }

vec3 spectral(float x) {
    return clamp(.50 + .50 * cosPeriodic(TAU * (x + vec3(.0, .667, .333))), 0.0, 1.0);
}

vec3 palette(vec3 base, float x) {
    if (uPalette < .5) return base;
    vec3 chosen;
    if (uPalette < 1.5) {
        vec3 accent = pow(clamp(uAccent, .025, 1.0), vec3(2.2));
        chosen = mix(accent, accent.brg, .36 + .30 * sinPeriodic(x));
    } else if (uPalette < 2.5) {
        chosen = mix(vec3(.015, .63, 1.), vec3(.55, .035, 1.), .5 + .5 * sinPeriodic(x));
    } else {
        chosen = mix(vec3(1., .23, .025), vec3(1., .75, .21), .5 + .5 * sinPeriodic(x));
    }
    return mix(base, chosen, .30);
}

float nearFar(float z, float farZ) {
    return smoothstep(.22, 1.05, z) *
        exp2(-z * .074) *
        (1.0 - smoothstep(farZ * .73, farZ, z));
}

float stationDepth(float i, float spacing) {
    return .12 + (i + 1. - fract(wrappedTravel() / spacing)) * spacing;
}

float stationIndex(float i, float spacing) {
    return mod(floor(wrappedTravel() / spacing) + i + 1., 3072. / spacing);
}

float stationPhase(float n, float spacing) {
    return spacePhase(n * spacing);
}

float lineAA(float d, float halfWidth, float pixel) {
    return 1. - smoothstep(max(0., halfWidth - pixel * .56), halfWidth + pixel * .68, abs(d));
}

vec3 glowLine(float d, float width, float pixel, vec3 color, float luminosity) {
    // Bounded cubic halo instead of evaluating an exponential for each line
    // at each fragment. Preserve separate antialiased bright core coverage.
    float core = lineAA(d, width, pixel);
    float haloScale = max(width * 4.6, pixel * 1.9);
    float halo = 1. - clamp(abs(d) / max(haloScale, .0005), 0., 1.);
    halo *= halo * (3. - 2. * halo);
    float attenuation = min(1., (width * 2. + .001) / max(pixel, .001));
    return (color * (core + halo * .22) + vec3(.83, .90, 1.) * core * .19)
        * (luminosity * attenuation);
}

float starCell(vec2 p, float spacing, float threshold) {
    vec2 i = floor(p * spacing);
    vec2 local = fract(p * spacing) - .5;
    float n = hash21(i);
    vec2 shift = vec2(hash21(i + 1.7), hash21(i - 2.4)) * .70 - .35;
    float radius = .040 + .038 * n;
    float d = length(local - shift);
    return step(threshold, n) * (1. - smoothstep(radius, radius + .055, d)) *
        (.20 + .78 * n * n);
}

vec3 stars(vec2 uv, float angle) {
    vec2 p = rotate2(uv, angle);
    float small = starCell(p + vec2(17.4, 8.1), 31., .965);
    float pin = starCell(p * 1.25 + vec2(4.8, -3.5), 48., .976);
    return small * vec3(.16, .22, .42) + pin * vec3(.20, .09, .28);
}

float polygon4(vec2 p) { return max(abs(p.x), abs(p.y)); }
float polygon6(vec2 p) {
    p = abs(p);
    return max(p.x, .5 * p.x + .8660254 * p.y);
}
float polygon8(vec2 p) {
    p = abs(p);
    return max(max(p.x, p.y), (p.x + p.y) * .70710678);
}

float portalShape(vec2 p, float variant) {
    if (variant < .5) return mix(polygon4(p), polygon8(p), .35);
    if (variant < 1.5) return polygon8(p);
    return polygon6(p);
}

vec2 passageBend(float phase) {
    return vec2(sinPeriodic(phase * 13.), cosPeriodic(phase * 17.)) * .20;
}

// C1: an extruded octagonal chamber. Inverse perspective intersects each
// screen ray with the wall directly; every longitudinal rib is a periodic
// strip on that surface. This keeps full-resolution nested architecture
// without marching through a fixed list of stations for every pixel.
#if NEEDS_WORLD(0)
vec3 tunnel(vec2 uv, float pixel) {
    float t = timePhase();
    float camera = spacePhase(wrappedTravel());
    float b = bass();
    float m = mid();
    float h = treble();
    vec2 ray = rotate2(uv * .93, .065 * sinPeriodic(camera * 11. + t * 4.));
    vec3 blue = palette(vec3(.006, .19, .98), camera);
    vec3 violet = palette(vec3(.39, .014, .92), camera + 1.7);
    vec3 pink = palette(vec3(.98, .014, .41), camera + 3.);
    vec3 cyan = palette(vec3(.016, .83, 1.), camera + 4.);
    float metric = max(polygon8(ray), .027);
    float z = (2.50 + .18 * b) / metric;
    float world = mod(wrappedTravel() + z, 3072.);
    // 3072 / 2.4 = 1280. The station boundary remains exact at clock wrap.
    float phase = world / 2.4;
    float bay = fract(phase);
    float station = floor(phase);
    // Analytic octagonal sector coordinate. The chamfer begins at the
    // square's 22.5-degree slope; no angular transcendental is needed.
    vec2 ar = abs(ray);
    float major = max(max(ar.x, ar.y), .001);
    float ratio = min(ar.x, ar.y) / major;
    float diagonal = step(.41421356, ratio);
    float halfPanel = mix(ratio * 1.20710678, (1. - ratio) * .85355339, diagonal);
    float panel = .5 + halfPanel;
    float axisFacet = ar.x >= ar.y ? (ray.x >= 0. ? 0. : 4.) : (ray.y >= 0. ? 2. : 6.);
    float cornerFacet = ray.x >= 0. ? (ray.y >= 0. ? 1. : 7.) : (ray.y >= 0. ? 3. : 5.);
    float facet = mix(axisFacet, cornerFacet, diagonal);
    float selector = hash21(vec2(station, facet));
    float seam = min(panel, 1. - panel);
    float fade = exp2(-z * .037) * (1. - smoothstep(46., 91., z));
    float angularPx = clamp(pixel / max(metric * 1.05, .025), .0015, .14);
    // Analytic projected screen footprint of the longitudinal coordinate;
    // distant ribs lose coverage instead of becoming an unresolved grid.
    float depthPx = clamp(pixel * z / max(metric * 2.4, .045), .003, .32);
    float frameD = min(bay, 1. - bay);
    float arch = .5 + .5 * cos((bay - .10) * TAU);
    float facetShade = .34 + .56 * cos(halfPanel * PI);
    float alternating = .32 + .68 * selector;
    vec3 wallTint = mix(blue, violet, .26 + .40 * selector);
    vec3 color = wallTint * fade * (.006 + .038 * facetShade + .022 * alternating * arch);
    color += violet * exp2(-length(ray) * 2.4) * .018;
    // The projecting bevel stays continuous. Recessed light strips stop
    // at the shoulder of each bay and recede into dark enamel at distance.
    float shoulder = smoothstep(.047, .22, frameD);
    float ports = (.16 + .84 * smoothstep(.23, .77, selector)) * (1. - smoothstep(.08, .29, depthPx));
    // Narrow local pearl cores are independent of chromatic edge halos.
    color += glowLine(frameD, .011, depthPx, mix(blue, pink, .18 + .64 * selector), .98 + .31 * b) * fade;
    float trim = min(abs(frameD - .052), abs(frameD - .105));
    color += glowLine(trim, .005, depthPx, mix(cyan, violet, step(.079, frameD)), .92 * ports) * fade;
    float bevel = smoothstep(.035, .08, frameD) * (1. - smoothstep(.13, .20, frameD));
    color += mix(blue, pink, .45 * arch) * bevel * fade * (.075 + .08 * b);
    color += glowLine(seam - .020, .004, angularPx, mix(blue, cyan, .80), (.84 + .23 * h) * (.12 + .88 * shoulder * ports)) * fade;
    float insetRail = min(abs(seam - .072), abs(seam - .20));
    color += glowLine(insetRail, .003, angularPx, mix(violet, pink, step(.136, seam) * .72), .52 * ports * shoulder) * fade;
    // The recessed side panels supply architectural depth behind the rims.
    float panelInset = smoothstep(.09, .16, seam) * (1. - smoothstep(.35, .43, seam));
    float plate = smoothstep(.15, .23, frameD);
    // Split the enamel into illuminated panes; at distance their
    // projected footprint fades before the pattern can alias.
    float shoulderLight = (1. - smoothstep(0., .14, abs(seam - .23))) * plate;
    float glint = 1. - smoothstep(.006, .023 + depthPx * .5, abs(frameD - (.36 - .10 * selector)));
    vec3 pane = mix(cyan, pink, step(.43, selector));
    color += (blue * .026 + violet * .022 * arch) * panelInset * plate * fade;
    color += pane * shoulderLight * ports * fade * (.051 + .32 * glint);
    if (uQuality > .5) {
        float brace = abs(bay - (.24 + .52 * seam));
        color += glowLine(brace, .0035, depthPx, blue, .48) * panelInset * fade;
        color += glowLine(abs(panel - .50), .0025, angularPx, cyan, .31) * plate * fade;
    }

    // Repeating tiny lamp clusters and a slow highlight travelling through
    // the stationary bays. Fixed seed, no generated random motion.
    float fine = fract(panel * 6. + .5) - .5;
    float ledDepth = abs(frameD - .055);
    vec2 lamp = vec2(fine * .36, ledDepth);
    float lampRadius = max(.0045, max(depthPx * .61, angularPx * .12));
    float glow = 1. - smoothstep(lampRadius, lampRadius * 3., length(lamp));
    float lampBrightness = .35 + .65 * (.5 + .5 * sinPeriodic(t * 26. + selector * TAU));
    vec3 lampColor = pane;
    color += lampColor * glow * glow * (1.05 + .25 * h + .20 * m) * lampBrightness * fade * (.28 + .88 * ports);
    // One second radius layer gives genuinely separated internal perspective
    // and nested trim without evaluating full per-station geometry.
    float innerZ = z * .83;
    float innerBay = fract((wrappedTravel() + innerZ) / 2.4);
    float innerRib = min(innerBay, 1. - innerBay);
    float innerFade = exp2(-innerZ * .046) * (1. - smoothstep(39., 83., innerZ));
    color += glowLine(min(innerRib, abs(innerRib - .042)), .0045, depthPx * .83,
        mix(pink, cyan, step(.021, innerRib)), .50) * innerFade;
    float farPoint = exp2(-metric * 24.);
    color += mix(pink,violet,.38) * farPoint * .32;
    color += vec3(.20, .045, .36) * farPoint * .18;
    return color;
}
#endif

#if NEEDS_WORLD(1)
// Triangular cell and stable per-facet identity for refractive glass planes.
vec3 triangleCell(vec2 uv, out vec2 id, out float edge) {
    vec2 grid = vec2(uv.x - uv.y * .57735027, uv.y * 1.15470054);
    vec2 cell = floor(grid);
    vec2 f = fract(grid);
    float upper = step(1., f.x + f.y);
    if (upper > .5) f = 1. - f;
    vec3 bary = vec3(f.x, f.y, 1. - f.x - f.y);
    id = cell + upper * .497;
    edge = max(0., min(bary.x, min(bary.y, bary.z)));
    return bary;
}

// C2: a mineral chamber with angular polygonal walls and layered triangular
// glass planes. Normals are correlated to seeded facets for stable reflection.
// Optical transmission models dispersed directional highlights from an analytic
// environment; this approximates spectral glass and does not claim ray tracing.
vec3 crystal(vec2 uv, float pixel) {
    float t = timePhase();
    float phaseCam = spacePhase(wrappedTravel());
    vec2 rayXY = rotate2(uv * .91, .09 * sinPeriodic(phaseCam * 9. + t * 7.));
    vec3 ray = normalize(vec3(rayXY, 1.));
    float m = mid();
    float h = treble();
    vec3 sapphire = palette(vec3(.015, .085, .52), phaseCam);
    vec3 ice = palette(vec3(.008, .71, 1.), phaseCam + 1.);
    vec3 indigo = palette(vec3(.23, .013, .64), phaseCam + 2.);
    vec3 color = stars(uv, 0.);
    // Perspective hit on the angular chamber. The wall is subdivided into
    // staggered triangular facets instead of repeated circular cross sections.
    float wallZ = 2.50 / max(.045, polygon6(rayXY));
    vec2 wall = rayXY * wallZ;
    float worldZ = mod(wrappedTravel() + wallZ, 3072.);
    float a = atan(wall.y, wall.x + .000001);
    vec2 id;
    float border;
    vec3 bary = triangleCell(vec2((a + PI) * (20. / TAU), worldZ / 1.6), id, border);
    float seed = hash21(id + vec2(3.1, seedValue()));
    float faceAngle = a + (seed - .5) * 1.15;
    vec3 normal = normalize(vec3(cosPeriodic(faceAngle), sinPeriodic(faceAngle), (seed - .5) * .94));
    vec3 ref = reflect(ray, normal);
    float faceLight = pow(max(dot(ref, normalize(vec3(-.6, .6, -.8))), 0.), 9.);
    float opposite = pow(max(dot(ref, normalize(vec3(.8, -.3, -.45))), 0.), 17.);
    float fresnel = pow(1. - clamp(abs(dot(ray, normal)), 0., 1.), 3.);
    float wallFade = exp2(-wallZ * .10);
    vec3 dispersion = spectral(seed + .23 * dot(ref, vec3(1.3, .7, .3)));
    vec3 face = mix(sapphire, indigo, seed);
    vec3 vividFacet = mix(face, dispersion, .18 + .36 * faceLight);
    float internal = exp2(-abs(bary.x - bary.z + .15 * (seed - .5)) * 26.);
    // Each triangle has an occluded interior and a refracted, offset ridge.
    float backPlane = smoothstep(.02, .26, border) * (.2 + .5 * seed);
    vec3 reflectedTint = mix(ice, dispersion, .58);
    color += (vividFacet * (.007 + seed * .041) + reflectedTint * faceLight * .85 +
        dispersion * opposite * 1.65 + ice * fresnel * .14 +
        dispersion * internal * (.09 + .27 * faceLight)) * wallFade * (1. - backPlane);
    float edgePx = max(.004, pixel * wallZ * .26);
    float wallStroke = lineAA(border, .0060, edgePx) * (.25 + .75 * seed);
    color += (mix(ice, dispersion, .7) * (wallStroke * .62 + exp2(-border * 68.) * .12)) * wallFade;
    float wallGlint = 1. - max(bary.x, max(bary.y, bary.z));
    color += dispersion * lineAA(wallGlint, .018, edgePx * .70) * step(.61, seed) *
        wallFade * (.45 + .3 * onset());
    color += glowLine(1. - max(bary.x, max(bary.y, bary.z)), .011, edgePx * .5,
        dispersion, .56) * step(.65, seed) * wallFade;

    float layers = uQuality < .5 ? 4. : (uQuality < 1.5 ? 6. : 8.);
    for (int i = 0; i < 8; i++) {
        float layer = float(i);
        if (layer >= layers) break;
        float layerId = layers - 1. - layer;
        float z = stationDepth(layerId, 4.);
        float index = stationIndex(layerId, 4.);
        // Reject beyond the longest possible blade before evaluating its
        // local transform. The maximum bend is .283 and the longest tip 5.4.
        float bound = 5.70 + 3. * pixel * z;
        if (dot(rayXY, rayXY) * z * z > bound * bound) continue;
        float phase = stationPhase(index, 4.);
        float r = hash21(vec2(index, 1.7));
        float roll = phase * 31. + (r - .5) * .85 + .09 * sinPeriodic(t * 17.);
        vec2 q = rotate2(rayXY * z - passageBend(phase), roll);
        float shape = length(q);
        float px = pixel * z * .92;
        if (shape < .38 - px * 2. || shape > 5.9 + px * 3.) continue;
        float angle = atan(q.y, q.x);
        float angular = (angle + PI) * (10. / TAU);
        float wedgeIndex = mod(floor(angular), 10.);
        float wedge = fract(angular);
        float wseed = hash21(vec2(index, wedgeIndex));
        // Every wedge is a different tapered mineral blade. Its contour is
        // angular and irregular rather than recopying a circular cross-section.
        float start = .56 + 1.06 * wseed + .21 * sinPeriodic(phase * 9. + t * 19.) + .14 * m;
        float end = 3.83 + .94 * r + .63 * sinPeriodic(wseed * TAU);
        float radialPart = clamp((shape - start) / (end - start), 0., 1.);
        float tipWidth = (.15 + .34 * wseed) * (.46 + .54 * (1. - abs(radialPart * 2. - 1.)));
        float tipCenter = .50 + (wseed - .5) * (.41 - .28 * radialPart);
        float side = (tipWidth - abs(wedge - tipCenter)) * shape * (TAU / 10.);
        float maskDist = min(min(shape - start, end - shape), side);
        float mask = smoothstep(-px, px, maskDist);
        if (mask < .001) continue;
        vec2 facetId;
        float facetEdge;
        vec3 bc = triangleCell(q * (2.35 + .58 * r) + vec2(.3 * r, .8), facetId, facetEdge);
        float facetSeed = hash21(facetId + vec2(index, r));
        float az = angle + (facetSeed - .5) * 1.9;
        vec3 n = normalize(vec3(cosPeriodic(az) * (.60 + .30 * bc.z),
            sinPeriodic(az) * (.65 + .25 * bc.x), -.32 - .90 * facetSeed));
        vec3 reflection = reflect(ray, n);
        float shine = pow(max(dot(reflection, normalize(vec3(.3, .7, -1.))), 0.), 14.);
        float secondary = pow(max(dot(reflection, normalize(vec3(-.8, -.3, -.55))), 0.), 17.);
        float fr = pow(1. - clamp(abs(dot(n, ray)), 0., 1.), 2.6);
        vec3 spectrum = spectral(facetSeed + reflection.x * .22 + reflection.y * .10);
        vec3 glass = mix(mix(sapphire, ice, .20 + .35 * facetSeed), spectrum, .29 + .38 * fr);
        float fade = nearFar(z, layers * 4. + 1.);
        float fill = mask * (.022 + .044 * facetSeed + .075 * fr) * fade;
        // The layers are translucent. Reflection/transmission vary per facet,
        // revealing dark cavities and fine chromatic edge glints behind them.
        float thickness = smoothstep(0., .18, maskDist) * (.24 + .41 * facetSeed);
        color *= 1. - (thickness + .09) * mask * fade;
        color += glass * fill * (.42 + facetSeed);
        float internalRay = lineAA(bc.x - bc.z + .24 * reflection.y, .016, px);
        color += spectrum * internalRay * facetSeed * facetSeed * .61 * mask * fade;
        float crease = exp2(-abs(bc.x - bc.y - .16 * reflection.y) * 33.);
        color += (ice * shine * 1.20 + spectrum * secondary * 1.55 + spectrum * crease * (.08 + fr * .43)) *
            mask * fade * (.78 + .28 * m);
        color += glowLine(facetEdge, .006, px * .7, mix(glass, spectrum, .77), .25 + h * .20) * mask * fade;
        color += glowLine(maskDist, .010, px, mix(ice, spectrum, .65), .62 + onset() * .15) * fade;
        // Tiny sharp glints at selected triangulation junctions.
        float atPoint = 1. - max(bc.x, max(bc.y, bc.z));
        color += spectrum * lineAA(atPoint, .021, px * .6) * step(.57, facetSeed) *
            fade * (.64 + .42 * onset());
    }
    return color;
}

#endif

#if NEEDS_WORLD(2)
// C3: phase-coherent, individually projected mandala stations. Each station
// has nested petals, interlaced filaments, patterned inlays and a radial jewel.
vec3 mandala(vec2 uv, float pixel) {
    float t = timePhase();
    float cam = spacePhase(wrappedTravel());
    vec2 ray = rotate2(uv * .90, .10 * sinPeriodic(cam * 9. + t * 5.));
    float b = bass();
    float m = mid();
    float h = treble();
    vec3 violet = palette(vec3(.46, .009, 1.), cam);
    vec3 cyan = palette(vec3(.006, .81, 1.), cam + 1.);
    vec3 pink = palette(vec3(.90, .011, .44), cam + 2.);
    vec3 amber = palette(vec3(1., .32, .045), cam + 3.);
    vec3 color = stars(uv, .07 * sinPeriodic(t * 7.)) + violet * exp2(-length(ray) * 27.) * .17;
    // Polar projection factors independent of station depth are evaluated once.
    float baseAngle = atan(ray.y, ray.x + .000001);
    float baseRho = length(ray);
    float rotation = .14 * sinPeriodic(t * 21.);
    // A small, filtered rosette anchors the receding layers. Constrain
    // its angular detail to rays that cover several actual output pixels.
    if (baseRho < .21) {
        float bloom = sinPeriodic(baseAngle * 8. - t * 43.) * smoothstep(pixel * 3., pixel * 16., baseRho);
        float hub = baseRho - (.081 + .008 * bloom) * (1. + .08 * b);
        color += glowLine(hub, .003, pixel, cyan, .81);
        color += glowLine(baseRho - .037 + bloom * .005, .003, pixel, pink, .84);
        color += violet * exp2(-baseRho * 39.) * .39;
    }
    float breath = 1. + .12 * b;
    float layers = uQuality < .5 ? 7. : (uQuality < 1.5 ? 10. : 12.);
    for (int i = 0; i < 12; i++) {
        float layer = float(i);
        if (layer >= layers) break;
        float z = stationDepth(layer, 3.);
        float index = stationIndex(layer, 3.);
        float phase = stationPhase(index, 3.);
        float rho = baseRho * z;
        float p = pixel * z * .90;
        // Transparent space outside this station cannot contribute. Keep the
        // entire antialias/halo support available near the silhouette.
        if (rho < .77 * breath - p * 2. || rho > 3.46 * breath + p * 3.) continue;
        float r = hash21(vec2(index, 5.9));
        // Handedness belongs to the station so it cannot flip when
        // the camera passes the nearest plane. Full periods fit clock wrap.
        float turn = mod(index, 2.) < .5 ? t * 32. : -t * 23.;
        float a = baseAngle + phase * 57. + rotation + turn;
        float petal = a * 8.0;
        float c = cosPeriodic(petal);
        float sn = sinPeriodic(petal);
        float c2 = 2. * c * c - 1.;
        float c3 = c * (4. * c * c - 3.);
        float filament = petal + sinPeriodic(petal * .5 + phase * 17.) * (.45 + .26 * m);
        float crown = (2.17 + .34 * c + .095 * c2) * breath;
        float lower = (1.72 - .30 * c + .062 * c3) * breath;
        float inner = (1.14 + .18 * (c * .777572 - sn * .628793) + .062 * c2) * breath;
        float fade = nearFar(z, layers * 3. + 1.) * smoothstep(.25, .95, baseRho / (pixel * 14.));
        float hue = .5 + .5 * sinPeriodic(petal * .25 + phase * 41.);
        vec3 petalColor = mix(violet, cyan, hue);
        vec3 fillColor = mix(pink, violet, .5 + .5 * cosPeriodic(petal + phase * 11.));
        // Petal veins and colored enamel in the space between sharp contours.
        float inlay = smoothstep(inner, inner + .045, rho) * (1. - smoothstep(crown - .055, crown, rho));
        float scallop = .36 + .56 * pow(abs(cosPeriodic(filament * .5)), 2.);
        color += fillColor * inlay * scallop * fade * .022;
        float outer = (2.78 + .25 * (c * .825336 - sn * .564642) + .15 * c2) * breath;
        color += glowLine(rho - outer, .009, p, mix(violet, cyan, hue), .72) * fade;
        color += glowLine(rho - crown, .012, p, petalColor, 1.15 + .20 * b) * fade;
        color += glowLine(rho - lower, .010, p, mix(pink, amber, hue * .45), .77) * fade;
        color += glowLine(rho - inner, .010, p, cyan, .72) * fade;
        float vein = abs(sinPeriodic(filament)) * max(rho, .4) / 8.;
        float veil = smoothstep(inner + .02, inner + .17, rho) * (1. - smoothstep(crown - .19, crown, rho));
        color += glowLine(vein, .006, p, mix(petalColor, pink, .36), .40 + h * .17) * veil * fade;
        // Counter-phased harmonic filaments and luminous tip beads remain
        // visible even at Low. Extra fine veins are reserved for richer tiers.
        float filamentSin = sinPeriodic(filament);
        float braid = rho - (1.94 + .22 * (c2 * .900447 - 2. * c * sn * .434966) + .12 * filamentSin) * breath;
        float filamentGap = (.044 + .028 * sn) * (1. - smoothstep(.02, .09, p));
        float thread = rho - (1.46 + .18 * sinPeriodic(filament + phase * 9.));
        color += glowLine(abs(braid) - filamentGap, .006, p, mix(cyan, violet, hue), .84) * fade;
        color += glowLine(thread, .007, p, mix(violet, cyan, .32), .79) * fade;
        float jewel = length(vec2((rho - crown) * .9, vein));
        float pearl = 1. - smoothstep(.005, .16, jewel);
        color += mix(violet, cyan, .30) * pearl * pearl * fade * (.32 + .32 * h);
        color += glowLine(jewel, .024, p, mix(cyan, amber, step(.62, r)), .94 + .35 * onset()) * fade;
        if (uQuality > .5) {
            float petalSlice = mod(petal + PI, TAU) - PI;
            float almond = length(vec2((rho - 2.42 * breath) * .92, petalSlice * .21)) -
                (.28 + .05 * cosPeriodic(petalSlice * 2.));
            float bead = length(vec2((rho - 2.72 * breath) * .8, vein));
            color += glowLine(almond, .008, p, petalColor, .48) * fade;
            color += glowLine(bead, .018, p, mix(cyan, amber, hue * .46), .54) * fade;
        }
    }
    return color;
}

#endif

#if NEEDS_WORLD(3)
// C4: dimensional warm-metal portals suspended in deep space. A signed
// radial/axial section gives each rim a round specular tube (never a broad
// painted outline). Near/far ring weights fade before entering/exiting view.
vec3 portals(vec2 uv, float pixel) {
    float t = timePhase();
    float phaseCam = spacePhase(wrappedTravel());
    vec2 ray = rotate2(uv * .86, .07 * sinPeriodic(phaseCam * 5. + t * 7.));
    vec3 gold = palette(vec3(1., .48, .10), phaseCam);
    vec3 pearl = palette(vec3(1., .83, .48), phaseCam + 1.);
    vec3 color = stars(ray, -.10);
    // A soft cosmic belt gives context without painting the negative space.
    float belt = exp2(-abs(ray.y + .08 * sinPeriodic(ray.x * 5.)) * 21.);
    color += vec3(.019, .012, .011) * belt *
        (.4 + .6 * sinPeriodic(ray.x * 7. + 1.3) * sinPeriodic(ray.x * 7. + 1.3));
    float layers = uQuality < .5 ? 6. : (uQuality < 1.5 ? 8. : 10.);
    for (int i = 0; i < 10; i++) {
        float layer = float(i);
        if (layer >= layers) break;
        float z = stationDepth(layer, 6.);
        float index = stationIndex(layer, 6.);
        float phase = stationPhase(index, 6.);
        float rnd = hash21(vec2(index, 6.));
        vec2 q = ray * z - .35 * (sinPeriodic(phase * vec2(31., 27.) + vec2(1., 2.)) -
            sinPeriodic(phaseCam * vec2(31., 27.) + vec2(1., 2.)));
        q = rotate2(q, .14 * sinPeriodic(phase * 49.));
        q.x *= .98 + .025 * sinPeriodic(phase * 13.);
        q.y *= 1.0 + .045 * cosPeriodic(phase * 17.);
        float ringRadius = 2.3 + .31 * rnd + .14 * bass();
        float radius = length(q);
        float d = radius - ringRadius;
        float px = pixel * z * .86;
        if (abs(d) > .26 + px * 3.) continue;
        float fade = nearFar(z, layers * 6. + 1.);
        float tubeRadius = .031 + .022 * rnd;
        float crossSection = clamp(d / tubeRadius, -1., 1.);
        float forwardNormal = sqrt(max(0., 1. - crossSection * crossSection));
        float azCos = q.x / max(radius, .001);
        float specular = pow(max(0., forwardNormal * .83 + crossSection * (.24 + .25 * azCos)), 9.);
        float shadow = (.36 + .60 * forwardNormal) * (.79 + .21 * azCos);
        float coverage = lineAA(d, tubeRadius, px);
        float halo = exp2(-pow(abs(d) / .112, 2.) * 1.6);
        color += gold * halo * .15 * fade;
        color += (gold * shadow * .67 + pearl * specular * (1.14 + onset() * .21)) *
            coverage * fade * min(1., tubeRadius * 2. / max(px, .002));
        color += glowLine(d - .54 * tubeRadius, .007, px, pearl, .35 + .32 * rnd) * fade;
        color += glowLine(d + .075, .007, px, gold, .29) * fade;
        // A narrow directional moving glint following the rounded rim.
        float direction = phase * 17. + t * 15. + rnd * TAU;
        vec2 n = q / max(radius, .001);
        vec2 lit = vec2(cosPeriodic(direction), sinPeriodic(direction));
        float spot = max(0., dot(n, lit) - .93) * 14.3;
        color += pearl * spot * spot * lineAA(d - .009, .018, px) * fade * (.66 + .22 * onset());
        if (uQuality > 1.5) {
            float az = atan(q.y, q.x);
            float segment = pow(max(0., cosPeriodic(az * 48.0 + phase * 91.)), 16.);
            color += pearl * segment * lineAA(d - .057, .010, px) * fade * .25;
        }
    }
    return color;
}

#endif

#if NEEDS_WORLD(4)
// C5: analytic hex-wave implicit field, warped in two axes. The high-gradient
// zero contour defines the interconnected liquid webs between organic holes.
// The normal is analytic and changes continuously with the membrane field.
float membraneField(vec2 p, out vec2 grad) {
    vec2 k1 = vec2(2.25, 0.);
    vec2 k2 = vec2(-1.125, 1.948557);
    vec2 k3 = vec2(-1.125, -1.948557);
    float a = dot(k1, p);
    float b = dot(k2, p);
    // k3 = -(k1 + k2). Reuse the two bounded sine/cosine pairs.
    vec2 ab = vec2(a, b);
    vec2 si = sinPeriodic(ab);
    vec2 co = cosPeriodic(ab);
    grad = -si.x * k1 - si.y * k2 + dot(si, co.yx) * k3;
    return co.x + co.y + co.x * co.y - si.x * si.y;
}

vec3 liquid(vec2 uv, float pixel) {
    float t = timePhase();
    float camera = spacePhase(wrappedTravel());
    vec2 ray = rotate2(uv * .83, .11 * sinPeriodic(camera * 9. + t * 6.));
    float b = bass();
    float m = mid();
    float h = treble();
    vec3 gold = palette(vec3(1., .49, .008), camera);
    vec3 ultramarine = palette(vec3(.003, .19, 1.), camera + 1.);
    vec3 lavender = palette(vec3(.33, .025, .70), camera + 2.);
    vec3 color = stars(uv, .11);
    // Rays through the far apertures catch the reflected gold of the
    // vanishing folds. This is local to the core and never a screen wash.
    float depthLight = exp2(-length(ray) * 16.);
    color += gold * depthLight * (.12 + .14 * m);
    float rayLength = length(ray);
    float theta = atan(ray.y, ray.x + .000001);
    vec3 incident = normalize(vec3(ray, 1.));
    float turn = .12 * sinPeriodic(t * 23.);
    float layers = uQuality < .5 ? 4. : (uQuality < 1.5 ? 6. : 8.);
    for (int i = 0; i < 8; i++) {
        float layer = float(i);
        if (layer >= layers) break;
        // Far to near: model colored transmission and local occlusion.
        float layerId = layers - 1. - layer;
        float z = stationDepth(layerId, 4.);
        float index = stationIndex(layerId, 4.);
        float phase = stationPhase(index, 4.);
        float seed = hash21(vec2(index, 7.3));
        float radius = rayLength * z;
        // Even at the maximum bass gain the far gate ends below 6.75.
        if (z >= 7. && radius >= 6.76) continue;
        float stationTurn = phase * 39. + turn;
        float angle = theta + stationTurn;
        float windowRadius = (1.00 + .23 * sinPeriodic(phase * 13.) + .14 * b) *
            (1. + .17 * sinPeriodic(angle * 3. + phase * 13.) + .11 * cosPeriodic(angle * 5. - phase * 19.));
        float gate = smoothstep(windowRadius - .10, windowRadius + .22, radius);
        float outer = 1. - smoothstep(windowRadius * 2.9, windowRadius * 3.75, radius);
        outer = mix(outer, 1., 1. - smoothstep(3., 7., z));
        gate *= outer * nearFar(z, layers * 4. + 1.);
        if (gate < .0005) continue;
        // Longitudinal folds and nonlinear warping break the lattice into
        // smoothly interwoven membranous architecture with stretched holes.
        vec2 p = rotate2(ray * z, stationTurn) * (.96 + .18 * seed);
        float flex = .38 + .13 * b;
        p += flex * vec2(sinPeriodic(p.y * .84 + phase * 19. + t * 25.), cosPeriodic(p.x * .82 - phase * 23. - t * 19.));
        p += .20 * vec2(sinPeriodic(p.x + p.y * .50 + phase * 13.), sinPeriodic(p.y - p.x * .6 - phase * 17.));
        p += .105 * sinPeriodic(3. * vec2(angle, angle + 1.0) + phase * 11.) * (1. + m * .34);
        vec2 gradient;
        float field = membraneField(p, gradient);
        // At -1 the field factors into three straight crossing families.
        // Keep a margin even with no bass. The warp carries the necks.
        float limit = -.61 + .10 * sinPeriodic(phase * 21. + t * 14.) + .08 * b;
        float gradLength = length(gradient);
        float distance = (field - limit) / max(gradLength, .9);
        float px = pixel * z * .60;
        float rim = max(.023, .040 + .014 * sinPeriodic(phase * 61.));
        // Keep black openings and slender material rather than a large soft
        // opaque fill. Cull optically irrelevant field values before shading.
        if (abs(distance) > .36 + px * 5.) continue;
        float thick = exp2(-distance * distance * 68.);
        float slope = clamp(distance / rim, -1., 1.);
        vec2 direction = gradient / max(gradLength, .001);
        vec3 n = normalize(vec3(direction * slope * .95, -sqrt(max(.025, 1. - slope * slope))));
        vec3 reflection = reflect(incident, n);
        float highlight = pow(max(0., dot(reflection, normalize(vec3(.42, -.48, -1.)))), 13.);
        float strip = pow(max(0., dot(reflection, normalize(vec3(-.64, .38, -.6)))), 10.);
        float fresnel = pow(abs(slope), 1.8);
        float warmth = .5 + .5 * sinPeriodic(phase * 43. + angle * 2. + .4);
        vec3 glass = mix(ultramarine, gold, smoothstep(.15, .83, warmth + depthLight));
        vec3 transmitted = mix(lavender, glass, .66 + .30 * reflection.y);
        float sheet = smoothstep(-.026, .022, distance) * (1. - smoothstep(.095, .24, distance));
        float transmission = gate * sheet * .26;
        color *= 1. - transmission;
        color += transmitted * transmission * (.15 + .38 * fresnel);
        color += (glass * thick * .105 + gold * highlight * 1.64 * thick +
            ultramarine * strip * 1.42 * thick) * gate;
        color += glowLine(distance - rim * .68, .010, px, glass, 1.26 + .15 * h) * gate;
        color += glowLine(distance + rim * .58, .008, px, mix(gold, lavender, .08), 1.04 + .7 * depthLight) * gate;
        if (uQuality > .5) {
            color += glowLine(distance - rim * .86, .005, px, ultramarine, .45) * gate;
            color += vec3(1., .78, .33) * lineAA(distance - rim * .64, .004, px) *
                highlight * gate * (.50 + .24 * onset());
        }
    }
    return color;
}

#endif

#if NEEDS_OBSIDIAN
// B: Obsidian's bounded local-space sculpture and independently projected
// translucent fragments. Global orientation is transformed once per ray,
// rather than repeating trigonometry at every sphere-trace sample.
float torus(vec3 p, vec2 radii) {
    return length(vec2(length(p.xz) - radii.x, p.y)) - radii.y;
}

float diamond(vec3 p, float size) {
    p = abs(p);
    return (p.x + p.y * .77 + p.z) * .652 - size;
}

vec2 closer(vec2 a, vec2 b) { return a.x < b.x ? a : b; }

mat3 sculptureBasis(float phase, float family) {
    float yaw = .36 + .37 * sinPeriodic(phase * 19.) + family * .19;
    float pitch = .24 + .22 * cosPeriodic(phase * 17.);
    float cy = cosPeriodic(yaw), sy = sinPeriodic(yaw);
    float cx = cosPeriodic(pitch), sx = sinPeriodic(pitch);
    return mat3(cy, -sx * sy, cx * sy, 0., cx, sx, -sy, -sx * cy, cx * cy);
}

vec3 worldNormal(vec3 n, mat3 basis, float stretch) {
    n.y /= stretch;
    return normalize(vec3(dot(basis[0], n), dot(basis[1], n), dot(basis[2], n)));
}

// The independent parts approach the finished sculpture, then rotate and
// shrink into distinct slivers. Their scales and displacements are shared by
// tracing, edge shading and fragment occlusion.
vec3 partSpace(vec3 p, float family, float part, vec3 scales, float scatter) {
    if (family < .5) {
        if (part < 1.5) return rotateX(p / scales.x, .42);
        if (part < 2.5) {
            vec3 q = rotateX(rotateY(p, 1.19), 1.11);
            q.x -= .48 * scales.y + scatter * .69;
            q.y += scatter * .18;
            return q / scales.y;
        }
        vec3 q = rotateX(rotateY(p, -.77), -.84);
        q.x += .46 * scales.z + scatter * .76;
        q.y -= scatter * .21;
        return q / scales.z;
    }
    if (family < 1.5) {
        if (part < 1.5) return rotateY(p / scales.x * vec3(1., .75, 1.), .40);
        if (part < 2.5) {
            vec3 q = p - vec3(.49 * scales.y + scatter * .78, .27 * scales.y + scatter * .11, .13);
            return rotateY(rotateX(q / scales.y, -.63), 1.47) * vec3(1.3, .68, 1.3);
        }
        vec3 q = p + vec3(.53 * scales.z + scatter * .77, .18 * scales.z, .10 + scatter * .18);
        return rotateY(q / scales.z, -.83) * vec3(1.4, .67, 1.);
    }
    if (part < 1.5) return rotateX(rotateY(p / scales.x, -.42), 1.05);
    if (part < 2.5) {
        vec3 q = p - vec3(.32 * scales.y + scatter * .67, .08 + scatter * .16, .14);
        return rotateX(rotateY(q / scales.y, 1.37), -.8) * vec3(1.45, .78, 1.22);
    }
    vec3 q = p + vec3(.49 * scales.z + scatter * .69, .06 + scatter * .12, .05);
    return rotateX(q / scales.z, .79);
}

float partDistance(vec3 p, float family, float part, vec3 scales, float scatter) {
    vec3 q = partSpace(p, family, part, scales, scatter);
    float scale = part < 1.5 ? scales.x : (part < 2.5 ? scales.y : scales.z);
    if (family < .5) {
        vec2 radii = part < 1.5 ? vec2(.89, .22) : part < 2.5 ? vec2(.60, .14) : vec2(.50, .127);
        return torus(q, radii) * scale;
    }
    if (family < 1.5) return diamond(q, part < 1.5 ? .71 : .43) * scale;
    if (part < 1.5) return torus(q, vec2(.82, .213)) * scale;
    if (part < 2.5) return diamond(q, .48) * scale;
    return torus(q, vec2(.47, .115)) * scale;
}

// A diamond is the intersection of four pairs of opposite planes. An
// analytic slab intersection skips sphere-trace steps on flat materials.
float traceDiamond(vec3 origin, vec3 direction, float size, float scale, float epsilon) {
    float oy = .77 * origin.y, dy = .77 * direction.y;
    vec4 o = vec4(origin.x + oy + origin.z, origin.x + oy - origin.z,
        origin.x - oy + origin.z, origin.x - oy - origin.z);
    vec4 d = vec4(direction.x + dy + direction.z, direction.x + dy - direction.z,
        direction.x - dy + direction.z, direction.x - dy - direction.z);
    float limit = (size + epsilon * 2.5 / scale) / .652;
    vec4 nearParallel = 1. - step(vec4(.0001), abs(d));
    if (dot(nearParallel, step(vec4(limit), abs(o))) > .5) return 1.0e4;
    vec4 inv = mix(vec4(-1.), vec4(1.), step(vec4(0.), d)) / max(abs(d), vec4(.0001));
    vec4 p = (-limit - o) * inv;
    vec4 q = (limit - o) * inv;
    vec4 enter = mix(min(p, q), vec4(-1.0e4), nearParallel);
    vec4 exit = mix(max(p, q), vec4(1.0e4), nearParallel);
    float n = max(max(enter.x, enter.y), max(enter.z, enter.w));
    float f = min(min(exit.x, exit.y), min(exit.z, exit.w));
    return f >= max(0., n) ? max(0., n) : 1.0e4;
}

// A transformed ray reaches each torus independently. Projection and
// conservative sphere bounds eliminate invisible components before tracing.
vec2 traceTorus(vec3 origin, vec3 direction, vec2 radii, float scale, float epsilon) {
    float bound = radii.x + radii.y + min(.18, epsilon * 4. / scale);
    float a = dot(direction, direction);
    float b = dot(origin, direction);
    float delta = b * b - a * (dot(origin, origin) - bound * bound);
    if (delta <= 0.) return vec2(1.0e4, 10.);
    float root = sqrt(delta);
    float distance = max(0., (-b - root) / a);
    float end = (-b + root) / a;
    float closest = 10.;
    int count = uQuality < .5 ? 19 : (uQuality < 1.5 ? 27 : 37);
    for (int i = 0; i < 37; i++) {
        if (i >= count || distance > end) break;
        float field = torus(origin + distance * direction, radii) * scale;
        closest = min(closest, abs(field));
        if (field < epsilon * max(1., distance)) return vec2(distance, closest);
        distance += max(.005, field * .83);
    }
    return vec2(1.0e4, closest);
}

vec2 tracePart(vec3 origin, vec3 direction, float family, float part,
    vec3 scales, float scatter, float epsilon) {
    vec3 o = partSpace(origin, family, part, scales, scatter);
    vec3 d = partSpace(origin + direction, family, part, scales, scatter) - o;
    float scale = part < 1.5 ? scales.x : (part < 2.5 ? scales.y : scales.z);
    if (family < .5) {
        vec2 radii = part < 1.5 ? vec2(.89, .22) : part < 2.5 ? vec2(.60, .14) : vec2(.50, .127);
        return traceTorus(o, d, radii, scale, epsilon);
    }
    if (family < 1.5) return vec2(traceDiamond(o, d, part < 1.5 ? .71 : .43, scale, epsilon), 10.);
    if (part < 1.5) return traceTorus(o, d, vec2(.82, .213), scale, epsilon);
    if (part < 2.5) return vec2(traceDiamond(o, d, .48, scale, epsilon), 10.);
    return traceTorus(o, d, vec2(.47, .115), scale, epsilon);
}

// Evaluate only the material hit by the primary ray when deriving its
// normal. No full sculpture or repeated global transforms for the gradient.
vec3 sculptureNormal(vec3 p, float family, float material, vec3 scales, float scatter, float e) {
    vec3 a = vec3(1., -1., -1.);
    vec3 b = vec3(-1., -1., 1.);
    vec3 c = vec3(-1., 1., -1.);
    vec3 d = vec3(1., 1., 1.);
    return normalize(a * partDistance(p + a * e, family, material, scales, scatter) +
        b * partDistance(p + b * e, family, material, scales, scatter) +
        c * partDistance(p + c * e, family, material, scales, scatter) +
        d * partDistance(p + d * e, family, material, scales, scatter));
}

vec3 glassEnvironment(vec3 d, vec3 one, vec3 other) {
    float beam = pow(max(0., dot(d, normalize(vec3(-.73, .48, -.28)))), 10.);
    float lamp = pow(max(0., dot(d, normalize(vec3(.75, -.28, -.20)))), 14.);
    float ribbon = exp2(-abs(d.y + .22 * d.x) * 18.) * (.38 + .62 * max(0., d.x));
    float sharp = exp2(-abs(d.x - .55 * d.y + .22 * d.z) * 37.) *
        (.20 + .80 * smoothstep(-.32, .24, d.y));
    float opposite = exp2(-abs(d.y - .58 * d.x + .2) * 29.) * smoothstep(-.38, .34, -d.x);
    return one * beam * 1.6 + other * lamp * 1.75 +
        mix(one, other, .5) * ribbon * .79 + vec3(1., .92, .78) * sharp * 1.23 + one * opposite * .82;
}

// Exact intersection with a thin tilted glass plane. This gives a stable
// projected edge and perspective-defined occlusion. Its bounded transparent
// material is lit analytically; no hidden surface render or reflection readback.
vec4 shardPlane(vec3 origin, vec3 direction, vec3 center, vec2 extent,
    vec2 angles, vec3 tint, float pixel, float illumination) {
    vec3 offset = origin - center;
    vec3 perpendicular = cross(offset, direction);
    float radiusSquared = dot(extent, extent) + .34 * (extent.x + extent.y) + .0578;
    if (dot(perpendicular, perpendicular) > radiusSquared * dot(direction, direction))
        return vec4(0., 0., 0., 1.0e4);
    vec3 o = rotateY(rotateX(offset, angles.x), angles.y);
    vec3 d = rotateY(rotateX(direction, angles.x), angles.y);
    if (abs(d.z) < .008) return vec4(0., 0., 0., 1.0e4);
    float depth = -o.z / d.z;
    if (depth <= 0.) return vec4(0., 0., 0., 1.0e4);
    vec2 pos = o.xy + d.xy * depth;
    vec2 box = abs(pos) - extent;
    float boundary = max(box.x, box.y);
    float px = clamp(pixel * depth / max(.1, abs(d.z)) * .45, .003, .050);
    if (boundary > px * 3. + .009) return vec4(0., 0., 0., 1.0e4);
    float fill = 1. - smoothstep(-px, px, boundary);
    float edge = 1. - smoothstep(px * .65, px * 2. + .006, abs(boundary));
    float halo = 1. - smoothstep(0., px * 3. + .017, abs(boundary));
    float fresnel = 1. - min(1., abs(d.z));
    float highlight = 1. - smoothstep(.008, .075, abs(pos.y + .42 * pos.x));
    float pearly = .30 + .70 * (1. - smoothstep(.04, .55, abs(pos.x + .6 * pos.y)));
    vec3 color = tint * fill * (.008 + .028 * fresnel);
    color += (tint * edge * (.60 + .22 * fresnel) + vec3(.88, .94, 1.) * edge * pearly * .58 +
        tint * halo * halo * .11 + vec3(.98, .86, .68) * highlight * fill * .18) * illumination;
    return vec4(color, depth);
}

vec3 obsidian(vec2 uv, float pixel) {
    float phase = timePhase();
    float seed = seedValue();
    float family = min(2., floor(seed * 3.));
    float cycle = fract(wrappedTime() / 24. + .35 + .13 * seed);
    float build = smoothstep(.004, .30 + .04 * seed, cycle);
    float breakApart = smoothstep(.66 + .04 * seed, .985, cycle);
    float assemble = build * (1. - breakApart);
    float scatter = sinPeriodic(PI * assemble) * (.75 + .20 * mid());
    float settle = sinPeriodic(PI * min(1., max(0., (cycle - .19) / .14))) * build * (1. - breakApart);
    // One connected refractive spine persists while the outer pieces
    // disassemble. No post-exposure change, and no phase discontinuity.
    vec3 scales = vec3(.45 + .55 * smoothstep(.02, .65, assemble),
        .23 + .77 * smoothstep(.12, .89, assemble),
        .135 + .865 * smoothstep(.20, 1., assemble)) * (1. + .017 * settle);
    // The elongated diamond family needs extra vertical camera clearance.
    if (family > .5 && family < 1.5) scales *= .84;
    float stretch = 1.0 + .075 * bass() + .032 * sinPeriodic(phase * 43.);
    vec3 ro = vec3(.02 * sinPeriodic(phase * 9.), .06 * cosPeriodic(phase * 7.), -3.95);
    vec3 rd = normalize(vec3(uv * .49, 1.));
    mat3 basis = sculptureBasis(phase, family);
    vec3 localRo = basis * ro, localRd = basis * rd;
    localRo.y /= stretch;
    localRd.y /= stretch;
    vec3 purple = palette(mix(vec3(.16, .026, .57), vec3(.62, .040, .91), seed), seed);
    vec3 cyan = palette(vec3(.028, .64, .97), seed + 1.);
    vec3 amber = palette(vec3(1., .32, .083), seed + 2.);
    vec3 color = vec3(0.);
    // Sparse original fragment dust is visible around the moving sculpture.
    // In darkness the material illumination is more restrained.
    if (length(uv) < 1.28) {
        float shardFog = exp2(-pow(max(0., length(uv) - .25) * 2.8, 2.)) *
            (1. - .68 * smoothstep(.1, .65, assemble));
        vec2 spread = rotate2(uv * (1.1 - .12 * assemble), phase * 12.);
        color += (starCell(spread + vec2(11., 7.), 18., .966) * purple +
            starCell(spread - vec2(3., 17.), 14., .965) * cyan) *
            shardFog * (.04 + .12 * energy());
    }

    // Each material is projected into local ray space once. Tracing
    // only its bounded silhouette avoids repeated union-field transforms.
    float eps = max(.003, pixel * .37);
    vec2 one = tracePart(localRo, localRd, family, 1., scales, scatter, eps);
    vec2 two = tracePart(localRo, localRd, family, 2., scales, scatter, eps);
    vec2 three = tracePart(localRo, localRd, family, 3., scales, scatter, eps);
    vec2 nearest = closer(closer(vec2(one.x, 1.), vec2(two.x, 2.)), vec2(three.x, 3.));
    float depth = nearest.x;
    float material = depth < 1.0e3 ? nearest.y : 0.;
    float closest = min(one.y, min(two.y, three.y));

    if (material > .5) {
        vec3 local = localRo + depth * localRd;
        vec3 n = worldNormal(sculptureNormal(local, family, material, scales, scatter,
            max(.002, eps * .77)), basis, stretch);
        float nd = clamp(abs(dot(n, rd)), 0., 1.);
        float fresnel = pow(1. - nd, 2.7);
        vec3 reflected = reflect(rd, n);
        vec3 transmitted = refract(rd, n, .72);
        vec3 tint = mix(purple, cyan, .45 + .45 * sinPeriodic(material * 1.7 + seed));
        if (family > 1.5) tint = mix(tint, amber, .21);
        vec3 reflectedLight = glassEnvironment(reflected, cyan, purple);
        if (uQuality > .5 && dot(transmitted, transmitted) > .001) {
            vec3 tLocal = basis * transmitted;
            tLocal.y /= stretch;
            vec3 interior = local + tLocal * .038;
            float thickness = .038;
            // Only the hit object is needed for the emerging refraction ray.
            for (int i = 0; i < 8; i++) {
                float d = partDistance(interior, family, material, scales, scatter);
                if (d > .001) {
                    vec3 exitNormal = worldNormal(sculptureNormal(interior, family, material,
                        scales, scatter, .004), basis, stretch);
                    vec3 outgoing = refract(transmitted, -exitNormal, 1.38);
                    if (dot(outgoing, outgoing) > .001) transmitted = outgoing;
                    break;
                }
                float advance = min(.13, max(.019, -d * .72));
                thickness += advance;
                interior += tLocal * advance;
                if (thickness > .85) break;
            }
        }
        vec3 transmittedLight = glassEnvironment(transmitted, purple, cyan) * .60;
        vec3 dispersion = spectral(dot(reflected + transmitted, vec3(.21, .38, .11)) +
            material * .13 + seed);
        float band = exp2(-abs(reflected.y + reflected.x * .18) * 29.);
        float crest = pow(max(0., dot(reflected, normalize(vec3(.22, .72, -.73)))), 45.);
        float side = pow(max(0., dot(reflected, normalize(vec3(-.91, .10, -.25)))), 29.);
        float internal = .5 + .5 * sinPeriodic((local.y + local.z) * 5. + seed * PI);
        vec3 glass = tint * (.004 + .005 * nd + .008 * internal);
        glass += reflectedLight * (.29 + fresnel * .91);
        glass += transmittedLight * (1.0 - fresnel * .70);
        glass += dispersion * (fresnel * .43 + band * .42 + side * .72);
        glass += tint * fresnel * (.48 + .22 * mid());
        glass += vec3(1., .91, .74) * crest * (1.49 + .29 * onset());
        glass += dispersion * side * (.71 + .18 * treble());
        glass += color * (.82 - .28 * fresnel);
        if (family > .5 && (family < 1.5 || (material > 1.5 && material < 2.5))) {
            vec3 crystalPoint = partSpace(local, family, material, scales, scatter);
            float edge = min(abs(crystalPoint.x), min(abs(crystalPoint.y), abs(crystalPoint.z)));
            float ridge = exp2(-edge * 62.);
            float innerFilament = exp2(-abs(crystalPoint.y + crystalPoint.x * .63 - .17) * 36.);
            glass = glass * (.30 + .17 * fresnel) +
                dispersion * ridge * 1.27 + vec3(.70, .82, 1.) * ridge * ridge * .48 +
                dispersion.zxy * innerFilament * (.09 + .27 * fresnel);
        }
        color = glass;
    } else {
        color += purple * exp2(-closest * closest * 500.) * .022;
    }

    // Three independently timed, thin volumetric-looking planes recreate
    // the choreography of growing edges, detached slivers and overlap
    // with the central sculpture. Distances are checked against the traced
    // object so fragments behind it do not shine through opaque silhouettes.
    float extent = .36 + .64 * assemble;
    float loosen = scatter * .35 + .19 * (1. - assemble);
    vec4 left = shardPlane(localRo, localRd,
        vec3(-.98 * assemble - loosen, -.20 * assemble, .35 + loosen),
        vec2(.23, .46) * extent, vec2(.28 + phase * 6., .48 + phase * 7.),
        purple, pixel, .72 + .25 * mid());
    vec4 right = shardPlane(localRo, localRd,
        vec3(.93 * assemble + loosen, .13 * assemble + loosen, -.19),
        vec2(.16, .37) * (extent * .8 + .12), vec2(-.15 + phase * 4., -.32 - phase * 9.),
        cyan, pixel, .76 + .28 * treble());
    color += left.rgb * step(left.w, depth);
    color += right.rgb * step(right.w, depth);
    if (uQuality > .5 || assemble < .40) {
        vec4 fragment = shardPlane(localRo, localRd,
            vec3(.27 * assemble, -.42 * assemble - loosen, -.58 + loosen),
            vec2(.23, .12) * (.22 + .75 * assemble), vec2(.85 + phase * 5., phase * 11.),
            mix(cyan, amber, .26), pixel, .77 + .23 * onset());
        color += fragment.rgb * step(fragment.w, depth);
    }
    return color;
}

#endif

#if !defined(DIMENSION_OBSIDIAN)
vec3 environment(float mode, vec2 uv, float pixel) {
#if NEEDS_WORLD(0)
    if (mode < .5) return tunnel(uv, pixel);
#endif
#if NEEDS_WORLD(1)
    if (mode < 1.5) return crystal(uv, pixel);
#endif
#if NEEDS_WORLD(2)
    if (mode < 2.5) return mandala(uv, pixel);
#endif
#if NEEDS_WORLD(3)
    if (mode < 3.5) return portals(uv, pixel);
#endif
#if NEEDS_WORLD(4)
    return liquid(uv, pixel);
#else
    return vec3(0.);
#endif
}

vec3 prism(vec2 uv, float pixel) {
#if defined(DIMENSION_WORLD)
    vec3 color = environment(float(DIMENSION_WORLD), uv, pixel);
#else
#if defined(DIMENSION_FROM) && defined(DIMENSION_TO)
    const float fromWorld = float(DIMENSION_FROM);
    const float toWorld = float(DIMENSION_TO);
#else
    float fromWorld = uFrom;
    float toWorld = uTo;
#endif
    float mixWeight = clamp(uBlend, 0., 1.);
    vec3 color;
    if (mixWeight >= .999 || abs(fromWorld - toWorld) < .1) {
        color = environment(toWorld, uv, pixel);
    } else if (mixWeight <= .001) {
        color = environment(fromWorld, uv, pixel);
    } else {
        // The two worlds share one advancing camera. A low-frequency
        // displacement moves the handoff between nearby features without
        // any radial threshold or added ring. Outside the local overlap
        // only a single environment is shaded.
        float drift = spacePhase(wrappedTravel()) * 13.;
        vec2 tide = sinPeriodic(vec2(uv.x * 3.7 + uv.y * 1.9 + drift,
                                    uv.y * 4.1 - uv.x * 1.3 - drift));
        float stage = (mixWeight - .5) * 1.76 + dot(tide, vec2(.085, .065));
        if (stage <= -.46) color = environment(fromWorld, uv, pixel);
        else if (stage >= .46) color = environment(toWorld, uv, pixel);
        else {
            vec3 leaving = environment(fromWorld, uv, pixel);
            vec3 arriving = environment(toWorld, uv, pixel);
            float amount = smoothstep(-.46, .46, stage);
            // Keep narrow bright features legible over the other world's
            // cavities. The correction and its slope vanish at each end.
            vec3 luma = vec3(.24, .64, .12);
            float relief = clamp(dot(arriving - leaving, luma), -.65, .65);
            amount += .64 * amount * (1. - amount) * relief;
            color = mix(leaving, arriving, amount);
        }
    }
#endif
    return color * (1. - .16 * smoothstep(.66, 2.4, length(uv)));
}
#endif

vec3 finishColor(vec3 color) {
    // Compress intense spectral cores smoothly while preserving saturation.
    // Scene math is linear-light radiance. Apply sRGB encoding exactly once.
    vec3 mapped = 1. - exp(-max(vec3(0.), color) * 1.24);
    vec3 low = mapped * 12.92;
    vec3 high = 1.055 * pow(mapped, vec3(1. / 2.4)) - .055;
    return mix(low, high, step(vec3(.0031308), mapped));
}

void main() {
    float height = max(1., uResolution.y);
    float pixel = 2. / height;
    vec2 uv = (2. * gl_FragCoord.xy - uResolution.xy) / height;
#if defined(DIMENSION_OBSIDIAN)
    vec3 color = obsidian(uv, pixel);
#elif defined(DIMENSION_WORLD) || (defined(DIMENSION_FROM) && defined(DIMENSION_TO))
    vec3 color = prism(uv, pixel);
#else
    vec3 color;
    if (uMode < .5) color = obsidian(uv, pixel);
    else color = prism(uv, pixel);
#endif
    gl_FragColor = vec4(clamp(finishColor(color * max(.08, uExposure)), 0., 1.), 1.);
}
