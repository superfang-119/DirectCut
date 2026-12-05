// OpenEditroom AMD FidelityFX FSR 1.0 Inspired Spatial Upscaler (WGSL, MIT License)
// Two-pass compute shader:
//   Pass 1 (pass_mode = 0): EASU — 12-tap Edge-Adaptive Spatial Upsampling (directional Lanczos2 kernel)
//   Pass 2 (pass_mode = 1): RCAS — 5-tap Robust Contrast-Adaptive Sharpening with anti-ringing clamp.

struct FsrUniforms {
    in_w : f32,
    in_h : f32,
    out_w : f32,
    out_h : f32,
    sharpness : f32, // RCAS sharpness [0.0 .. 1.0], default 0.35
    pass_mode : u32, // 0 = EASU upscale, 1 = RCAS sharpen
    _pad0 : u32,
    _pad1 : u32,
};

@group(0) @binding(0) var src_tex : texture_2d<f32>;
@group(0) @binding(1) var dst_tex : texture_storage_2d<rgba8unorm, write>;
@group(0) @binding(2) var<uniform> u : FsrUniforms;

fn luma_fast(c : vec3<f32>) -> f32 {
    return 0.299 * c.r + 0.587 * c.g + 0.114 * c.b;
}

fn fetch_clamped(p : vec2<i32>, dims : vec2<i32>) -> vec3<f32> {
    let c = clamp(p, vec2<i32>(0, 0), dims - vec2<i32>(1, 1));
    return textureLoad(src_tex, c, 0).rgb;
}

// Fast Lanczos-2 approximation from AMD FidelityFX FSR 1.0 EASU (MIT)
fn easu_tap(
    acc_c : ptr<function, vec3<f32>>,
    acc_w : ptr<function, f32>,
    off : vec2<f32>,
    dir : vec2<f32>,
    len : vec2<f32>,
    lob : f32,
    clp : f32,
    c : vec3<f32>
) {
    let v = vec2<f32>(
        off.x * dir.x + off.y * dir.y,
        off.x * (-dir.y) + off.y * dir.x
    ) * len;
    let d2 = min(dot(v, v), clp);
    var wB = (2.0 / 5.0) * d2 - 1.0;
    var wA = lob * d2 - 1.0;
    wB = wB * wB;
    wA = wA * wA;
    wB = (25.0 / 16.0) * wB - (25.0 / 16.0 - 1.0);
    let w = wB * wA;
    *acc_c += c * w;
    *acc_w += w;
}

fn easu_dir(
    dir : ptr<function, vec2<f32>>,
    len : ptr<function, f32>,
    pp : vec2<f32>,
    biS : bool, biT : bool, biU : bool, biV : bool,
    lA : f32, lB : f32, lC : f32, lD : f32, lE : f32
) {
    var w = 0.0;
    if (biS) { w = (1.0 - pp.x) * (1.0 - pp.y); }
    if (biT) { w = pp.x * (1.0 - pp.y); }
    if (biU) { w = (1.0 - pp.x) * pp.y; }
    if (biV) { w = pp.x * pp.y; }

    let dc = lD - lC;
    let cb = lC - lB;
    let lenX = max(abs(dc), abs(cb));
    var dirX = lD - lB;
    (*dir).x += dirX * w;
    let invX = select(0.0, 1.0 / lenX, lenX > 1e-5);
    let lx = clamp(abs(dirX) * invX, 0.0, 1.0);

    let ec = lE - lC;
    let ca = lC - lA;
    let lenY = max(abs(ec), abs(ca));
    var dirY = lE - lA;
    (*dir).y += dirY * w;
    let invY = select(0.0, 1.0 / lenY, lenY > 1e-5);
    let ly = clamp(abs(dirY) * invY, 0.0, 1.0);

    *len += (lx * lx + ly * ly) * w;
}

@compute @workgroup_size(8, 8, 1)
fn main(@builtin(global_invocation_id) gid : vec3<u32>) {
    let out_dims = vec2<u32>(u32(u.out_w), u32(u.out_h));
    if (gid.x >= out_dims.x || gid.y >= out_dims.y) {
        return;
    }

    let in_dims = vec2<i32>(textureDimensions(src_tex));

    // ---- Pass 2: RCAS (5-tap Robust Contrast-Adaptive Sharpening) ----
    if (u.pass_mode == 1u) {
        let p = vec2<i32>(gid.xy);
        let b = fetch_clamped(p + vec2<i32>(0, -1), in_dims);
        let d = fetch_clamped(p + vec2<i32>(-1, 0), in_dims);
        let e = fetch_clamped(p, in_dims);
        let f = fetch_clamped(p + vec2<i32>(1, 0), in_dims);
        let h = fetch_clamped(p + vec2<i32>(0, 1), in_dims);

        let bL = luma_fast(b);
        let dL = luma_fast(d);
        let eL = luma_fast(e);
        let fL = luma_fast(f);
        let hL = luma_fast(h);

        let minL = min(min(bL, dL), min(fL, hL));
        let maxL = max(max(bL, dL), max(fL, hL));
        let min4 = min(minL, eL);
        let max4 = max(maxL, eL);

        let hitMin = min4 / max(4.0 * max4, 1e-5);
        let hitMax = (1.0 - max4) / max(4.0 * min4 - 4.0, -1e-5);
        let lobe = max(-hitMin, hitMax);
        let limit = 0.25 - (1.0 / 16.0);
        let w = clamp(lobe, -limit, 0.0) * clamp(u.sharpness, 0.0, 1.0);

        let out_c = clamp((w * (b + d + f + h) + e) / max(1.0 + 4.0 * w, 1e-4), vec3<f32>(0.0), vec3<f32>(1.0));
        textureStore(dst_tex, p, vec4<f32>(out_c, 1.0));
        return;
    }

    // ---- Pass 1: EASU (12-tap Edge-Adaptive Spatial Upsampling) ----
    let pp_full = (vec2<f32>(gid.xy) + vec2<f32>(0.5)) * (vec2<f32>(u.in_w, u.in_h) / vec2<f32>(u.out_w, u.out_h)) - vec2<f32>(0.5);
    let fp = floor(pp_full);
    let pp = pp_full - fp;
    let base = vec2<i32>(fp);

    // 12-tap cross neighborhood:
    //     b c
    //   e f g h
    //   i j k l
    //     n o
    let b = fetch_clamped(base + vec2<i32>(0, -1), in_dims);
    let c = fetch_clamped(base + vec2<i32>(1, -1), in_dims);
    let e = fetch_clamped(base + vec2<i32>(-1, 0), in_dims);
    let f = fetch_clamped(base + vec2<i32>(0,  0), in_dims);
    let g = fetch_clamped(base + vec2<i32>(1,  0), in_dims);
    let h = fetch_clamped(base + vec2<i32>(2,  0), in_dims);
    let i = fetch_clamped(base + vec2<i32>(-1, 1), in_dims);
    let j = fetch_clamped(base + vec2<i32>(0,  1), in_dims);
    let k = fetch_clamped(base + vec2<i32>(1,  1), in_dims);
    let l = fetch_clamped(base + vec2<i32>(2,  1), in_dims);
    let n = fetch_clamped(base + vec2<i32>(0,  2), in_dims);
    let o = fetch_clamped(base + vec2<i32>(1,  2), in_dims);

    var dir = vec2<f32>(0.0, 0.0);
    var len = 0.0;
    easu_dir(&dir, &len, pp, true,  false, false, false, luma_fast(b), luma_fast(e), luma_fast(f), luma_fast(g), luma_fast(j));
    easu_dir(&dir, &len, pp, false, true,  false, false, luma_fast(c), luma_fast(f), luma_fast(g), luma_fast(h), luma_fast(k));
    easu_dir(&dir, &len, pp, false, false, true,  false, luma_fast(f), luma_fast(i), luma_fast(j), luma_fast(k), luma_fast(n));
    easu_dir(&dir, &len, pp, false, false, false, true,  luma_fast(g), luma_fast(j), luma_fast(k), luma_fast(l), luma_fast(o));

    let dir2 = dot(dir, dir);
    if (dir2 < (1.0 / 32768.0)) {
        dir = vec2<f32>(1.0, 0.0);
    } else {
        dir = dir * inverseSqrt(dir2);
    }

    len = len * 0.5;
    len = len * len;
    let stretch = (dir.x * dir.x + dir.y * dir.y) / max(abs(dir.x), abs(dir.y));
    let len2 = vec2<f32>(1.0 + (stretch - 1.0) * len, 1.0 - 0.5 * len);
    let lob = 0.5 + ((1.0 / 4.0 - 0.04) - 0.5) * len;
    let clp = 1.0 / lob;

    let min4 = min(min(f, g), min(j, k));
    let max4 = max(max(f, g), max(j, k));

    var acc_c = vec3<f32>(0.0);
    var acc_w = 0.0;
    easu_tap(&acc_c, &acc_w, vec2<f32>( 0.0, -1.0) - pp, dir, len2, lob, clp, b);
    easu_tap(&acc_c, &acc_w, vec2<f32>( 1.0, -1.0) - pp, dir, len2, lob, clp, c);
    easu_tap(&acc_c, &acc_w, vec2<f32>(-1.0,  0.0) - pp, dir, len2, lob, clp, e);
    easu_tap(&acc_c, &acc_w, vec2<f32>( 0.0,  0.0) - pp, dir, len2, lob, clp, f);
    easu_tap(&acc_c, &acc_w, vec2<f32>( 1.0,  0.0) - pp, dir, len2, lob, clp, g);
    easu_tap(&acc_c, &acc_w, vec2<f32>( 2.0,  0.0) - pp, dir, len2, lob, clp, h);
    easu_tap(&acc_c, &acc_w, vec2<f32>(-1.0,  1.0) - pp, dir, len2, lob, clp, i);
    easu_tap(&acc_c, &acc_w, vec2<f32>( 0.0,  1.0) - pp, dir, len2, lob, clp, j);
    easu_tap(&acc_c, &acc_w, vec2<f32>( 1.0,  1.0) - pp, dir, len2, lob, clp, k);
    easu_tap(&acc_c, &acc_w, vec2<f32>( 2.0,  1.0) - pp, dir, len2, lob, clp, l);
    easu_tap(&acc_c, &acc_w, vec2<f32>( 0.0,  2.0) - pp, dir, len2, lob, clp, n);
    easu_tap(&acc_c, &acc_w, vec2<f32>( 1.0,  2.0) - pp, dir, len2, lob, clp, o);

    // Anti-ringing clamp to the 4 inner bilinear neighbors (f, g, j, k).
    let out_c = clamp(acc_c / max(acc_w, 1e-5), min4, max4);
    textureStore(dst_tex, vec2<i32>(gid.xy), vec4<f32>(out_c, 1.0));
}
