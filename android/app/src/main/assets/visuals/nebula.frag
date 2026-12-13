// Portable GLSL ES 1.00. The host supplies audio features and an existing theme accent.
precision highp float;

uniform vec2 resolution;
uniform vec3 accent;
uniform vec4 lowBands;
uniform vec4 upperBands;
uniform vec4 rhythm;
uniform vec4 atmospheric;
uniform vec3 pitches;
uniform vec3 pitchStrength;
uniform vec4 camera;
uniform vec4 material;
uniform vec4 preset;
uniform float time;
uniform float seed;
uniform float detail;

const float TAU = 6.2831853;
float capCloud(float radius, float phase);
float midrangePulse(float angle, float radius);

mat2 turn(float phase) {
    float s = sin(phase);
    float c = cos(phase);
    return mat2(c, -s, s, c);
}

float hash(vec2 p) {
    vec3 q = fract(vec3(p.xyx) * vec3(.1031, .1173, .1379) + seed);
    q += dot(q, q.yzx + 19.19);
    return fract((q.x + q.y) * q.z);
}

float noise(vec2 p) {
    vec2 whole = floor(p);
    vec2 f = fract(p);
    f = f*f*(3.0-2.0*f);
    return mix(mix(hash(whole), hash(whole+vec2(1,0)), f.x),
               mix(hash(whole+vec2(0,1)), hash(whole+vec2(1,1)), f.x), f.y);
}

float cloud(vec2 p) {
    float value = noise(p) * .61;
    p = mat2(1.61, 1.12, -1.12, 1.61) * p;
    value += noise(p+3.8) * .28;
    if (detail > .3) value += noise(p*1.98-2.8) * .13;
    return value;
}

float ribbon(float distance, float width, float halo, float px) {
    float core = 1.0 - smoothstep(width, width + px, distance);
    float bloom = halo / (1.0 + distance*distance/(width*width*32.0 + .0002));
    return core + bloom;
}

float segment(vec2 p, vec2 a, vec2 b) {
    vec2 ab = b-a;
    vec2 ap = p-a;
    return length(ap - ab * clamp(dot(ap,ab) / dot(ab,ab), 0.0,1.0));
}

vec2 starPosition(vec2 cell) {
    return .2 + .6 * vec2(hash(cell+vec2(71,22)), hash(cell+vec2(12,53)));
}

// Three projected particle fields with depth-dependent perspective and sparse links.
float dust(vec2 p, float size, float density, float links) {
    vec2 cell = floor(p);
    vec2 local = fract(p);
    float present = step(1.0-density, hash(cell));
    vec2 star = starPosition(cell);
    float d = length(local-star);
    float lights = present * (1.0 - smoothstep(size, size*2.8, d));
    lights += present * .25 * size / (d + size);
    if (links > .01 && hash(cell+7.1) > .65) {
        vec2 next = starPosition(cell+vec2(1,0)) + vec2(1,0);
        lights += (1.0 - smoothstep(size*.26, size*.9, segment(local, star, next))) * links;
    }
    return lights;
}

vec3 noteStructure(vec2 p, float pitch, float power, vec3 ink, float px) {
    if (power < .07) return vec3(0.0);
    float phase = TAU * fract(pitch / 12.0);
    vec2 local = turn(phase+time*.063) * p;
    local.x -= .28 + power*.23;
    local.y *= 1.38;
    float shape = length(local) - (.22 + .035*sin(atan(local.y,local.x)*3.0+time*.48));
    float thin = ribbon(abs(shape), .0022 + px*.48, material.x*.27, px) * power;
    return ink * thin * (.25 + lowBands.w*.58 + rhythm.z*.25);
}

vec3 nebula(vec2 pixel) {
    float px = 1.45 / resolution.y;
    vec2 p = (2.0*pixel-resolution) / resolution.y;
    // Camera velocity is integrated by the host. Changing movement does not cut to a new pose.
    p = turn(camera.z) * (p-camera.xy);
    float r = length(p);
    float a = atan(p.y,p.x + .00001);
    float deepImpulse = lowBands.x;
    float bass = lowBands.y;
    float middle = lowBands.z + lowBands.w;
    float spark = upperBands.x*.25 + upperBands.y*.7 + upperBands.z*.8;
    float emphasis = rhythm.x;
    float vocal = upperBands.w;
    float vignette = 1.0 / (1.0 + r*r*.62);
    vec3 theme = mix(vec3(dot(accent,vec3(.299,.587,.114))), accent, material.z);
    vec3 ice = mix(theme, theme.brg, .33*material.z);
    vec3 violet = mix(theme, theme.gbr, .68*material.z);
    vec3 copper = mix(theme, (theme.rbg*.75+theme*.25), .75*material.z);
    vec3 pale = mix(theme, vec3(.9,.96,1.0), .45);
    vec3 color = vec3(.007,.011,.019) + theme*.016;
    float core = exp(-r*r*(3.6-1.25*deepImpulse));
    float curl = .32*sin(time*.093 + r*2.3) + .18*cos(time*.071 - r*2.4);
    vec2 q = turn(curl + sin(r*1.77 + time*.113)*.31) * p;
    q.x += sin(q.y*2.6-time*.11)*.27;
    vec2 drift = vec2(time*.064, -time*.078);
    float depthCloud = cloud(q*(2.35+preset.w*.61)+vec2(24,31)+drift);
    float veiling = smoothstep(.31,.88,depthCloud);
    float backCloud = cloud(q*1.72-11.6-drift*.43);
    float lane = .40+.60*sin(2.0*a + 5.3*log(.34+r)-time*.22)*.5;
    color += (ice * veiling * .72 + violet * backCloud*.38) *
        vignette * (.42 + middle*.52 + deepImpulse*.35) * (.41 + lane*.39);
    color += violet * core * (.3 + deepImpulse*.37);
    color += (ice * .16 + violet*.12) * veiling * capCloud(r, time);

    // Layered luminous arms with taper, harmonic twist, and a curved filament inside each ribbon.
    float spiral = a + log(.19+r)*(2.4+1.7*preset.x + .58*lowBands.z) - time*.26;
    float filament = .1*sin(r*12.0-time*1.3) + .16*sin(a*3.0+time*.58+lowBands.w*1.4);
    float localOpacity = smoothstep(.035,.22,r) * vignette * (.28 + veiling*.6);
    float arm1 = abs(sin(2.0*spiral+filament));
    float arm2 = abs(sin(2.0*spiral+filament*1.3 + .48 + vocal*.55));
    float tail = material.y;
    float arms = ribbon(arm1, .04 + .047*middle, .82*material.x, px*1.4);
    arms *= (.48 + .52*sin(a*3.0 - r*4.5 - time*.45)*.5);
    float threads = ribbon(arm2, .018 + vocal*.06, material.x*(.23+vocal*.45), px*1.5);
    color += ice * arms * localOpacity * (.50 + .35*preset.y + midrangePulse(a,r));
    color += copper * threads * localOpacity * (.18 + vocal*1.6 + tail*.32);
    if (detail > .4) {
        float web = abs(sin(spiral*5.0+time*.61+r*3.5));
        color += violet * ribbon(web, .009, .25*material.x, px*2.0) *
            localOpacity * (.2 + spark*.3) * veiling;
    }

    // Ribbons rise in the center on vocal estimates. These are separate from the broad mids.
    float inner = length(turn(.42 + sin(time*.2)*.17)*p*vec2(.72,1.45));
    float streak = abs(inner - (.52 + .24*sin(a*2.0 + time*.34) +
        .11*sin(a*3.0-time*.18+lowBands.w*1.3)));
    color += pale * ribbon(streak, .0015 + .01*vocal, material.x*tail*.81, px) *
        (.044 + vocal*.65) * exp(-r*.79);
    color += noteStructure(p, pitches.x, pitchStrength.x, pale, px);
    color += noteStructure(p, pitches.y, pitchStrength.y, ice, px);
    color += noteStructure(p, pitches.z, pitchStrength.z, violet, px);

    // Pressure waves follow sub-bass frequency. Percussive rings expand from detected onsets.
    float wave = abs(sin(7.0*r + log(.19+r)*2.2 - time*(.8+atmospheric.x*.51)));
    color += violet * ribbon(wave, .06, material.x*.42, px) * deepImpulse * .31 * vignette;
    float ring = abs(length(p * vec2(1.0, .78)) - (.1 + rhythm.y*2.8));
    color += pale * ribbon(ring,.006+emphasis*.011,material.x*.4,px) *
        emphasis * (.72+.28*bass) * vignette;
    float beat = abs(length(p) - .08 - atmospheric.w*1.35);
    color += ice * ribbon(beat,.004,.13,px) * .14 * atmospheric.z * vignette;

    float density = preset.z;
    vec2 field = q / (.58+r*(.21+preset.w*.14));
    float t = camera.w;
    float particles = dust(field*(6.4+atmospheric.y*3.0) + vec2(8.0-t*.28,t*.42),
        .018+spark*.028, density, .078+.10*middle);
    particles += dust(field*12.0 + vec2(t*.27,17.0-t*.13), .027+spark*.024, density*.83, 0.0)*.46;
    if (detail > .5) particles += dust(field*23.0 + vec2(-t*.16,t*.12), .034+spark*.025, density*.83, .035)*.45;
    color += pale * particles * (.56 + spark*.8) * vignette * (.45 + .55*veiling);
    color = color * material.w;
    return color / (vec3(1.0) + color) * .96;
}

float capCloud(float radius, float phase) {
    float rim = 1.0 + (radius - .55)*(radius - .55)*8.9;
    return (.8+.20*sin(phase*.27+radius)) / rim;
}

float midrangePulse(float angle, float radius) {
    return (.16+lowBands.z*.52+rhythm.w*.31) * (.68+.32*sin(angle*3.0 + radius*5.0-time*.32));
}

void main() {
    gl_FragColor = vec4(nebula(gl_FragCoord.xy), 1.0);
}
