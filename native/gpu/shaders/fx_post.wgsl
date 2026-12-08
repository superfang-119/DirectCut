// DirectCut Per-Clip Post-FX Compute Shader (WGSL) — Wave 2 (v2.0.0)
// 100% clean-room MIT implementation of 18 GPU visual effects with full per-effect parameters
// and negative sentinel (-1.0) so explicit 0.0 values are never swallowed:
//   0=mosaic, 1=gaussian_blur, 2=magnifier, 3=luma_key, 4=handheld_shake,
//   5=tilt_shift, 6=glow, 7=glitch, 8=rgb_split, 9=light_leak,
//   10=film_grain, 11=vignette, 12=duotone, 13=fisheye, 14=clarity,
//   15=posterize, 16=halation, 17=sharpen.

struct FxPostUniforms {
    fx_kind : u32,
    intensity : f32,
    time_sec : f32,
    aspect : f32,

    p0 : f32, // effect-specific param 0 (-1.0 = unset sentinel except rgb_split angle)
    p1 : f32, // effect-specific param 1 (-1.0 = unset sentinel)
    p2 : f32, // effect-specific param 2 (-1.0 = unset sentinel)
    p3 : f32, // effect-specific param 3 (-1.0 = unset sentinel)

    p4 : f32, // optional region_x (0.5 default)
    p5 : f32, // optional region_y (0.5 default)
    p6 : f32, // optional region_w (0 = full frame)
    p7 : f32, // optional region_h (0 = full frame)

    is_solid : u32,
    solid_r : f32,
    solid_g : f32,
    solid_b : f32,
};

@group(0) @binding(0) var src_tex : texture_2d<f32>;
@group(0) @binding(1) var lin_sampler : sampler;
@group(0) @binding(2) var dst_tex : texture_storage_2d<rgba8unorm, write>;
@group(0) @binding(3) var<uniform> u : FxPostUniforms;

fn hash12(p : vec2<f32>) -> f32 {
    var p3 = fract(vec3<f32>(p.x, p.y, p.x) * 0.1031);
    p3 += vec3<f32>(dot(p3, p3.yzx + vec3<f32>(33.33)));
    return fract((p3.x + p3.y) * p3.z);
}

fn luma709(c : vec3<f32>) -> f32 {
    return dot(c, vec3<f32>(0.2126, 0.7152, 0.0722));
}

fn hsv_to_rgb_fx(h_deg : f32, s : f32, v : f32) -> vec3<f32> {
    let h = fract(h_deg / 360.0) * 6.0;
    let c = v * s;
    let x = c * (1.0 - abs(h - 2.0 * floor(h * 0.5) - 1.0));
    let m = v - c;
    var rgb = vec3<f32>(c, 0.0, x);
    if (h < 1.0) { rgb = vec3<f32>(c, x, 0.0); }
    else if (h < 2.0) { rgb = vec3<f32>(x, c, 0.0); }
    else if (h < 3.0) { rgb = vec3<f32>(0.0, c, x); }
    else if (h < 4.0) { rgb = vec3<f32>(0.0, x, c); }
    else if (h < 5.0) { rgb = vec3<f32>(x, 0.0, c); }
    return rgb + vec3<f32>(m);
}

fn sample_src(uv : vec2<f32>) -> vec4<f32> {
    if (u.is_solid != 0u) {
        return vec4<f32>(u.solid_r, u.solid_g, u.solid_b, 1.0);
    }
    return textureSampleLevel(src_tex, lin_sampler, clamp(uv, vec2<f32>(0.0), vec2<f32>(1.0)), 0.0);
}

fn blur13(uv : vec2<f32>, radius_y : f32) -> vec4<f32> {
    if (radius_y < 0.0004) {
        return sample_src(uv);
    }
    let rx = radius_y / max(u.aspect, 0.1);
    let ry = radius_y;
    let d = 0.70710678;
    var acc = sample_src(uv) * 0.20;
    acc += sample_src(uv + vec2<f32>( rx * 0.5, 0.0)) * 0.10;
    acc += sample_src(uv + vec2<f32>(-rx * 0.5, 0.0)) * 0.10;
    acc += sample_src(uv + vec2<f32>(0.0,  ry * 0.5)) * 0.10;
    acc += sample_src(uv + vec2<f32>(0.0, -ry * 0.5)) * 0.10;
    acc += sample_src(uv + vec2<f32>( rx, 0.0)) * 0.05;
    acc += sample_src(uv + vec2<f32>(-rx, 0.0)) * 0.05;
    acc += sample_src(uv + vec2<f32>(0.0,  ry)) * 0.05;
    acc += sample_src(uv + vec2<f32>(0.0, -ry)) * 0.05;
    acc += sample_src(uv + vec2<f32>( rx * d,  ry * d)) * 0.05;
    acc += sample_src(uv + vec2<f32>(-rx * d,  ry * d)) * 0.05;
    acc += sample_src(uv + vec2<f32>( rx * d, -ry * d)) * 0.05;
    acc += sample_src(uv + vec2<f32>(-rx * d, -ry * d)) * 0.05;
    return acc;
}

@compute @workgroup_size(8, 8, 1)
fn main(@builtin(global_invocation_id) gid : vec3<u32>) {
    let dims = textureDimensions(dst_tex);
    if (gid.x >= dims.x || gid.y >= dims.y) {
        return;
    }
    let uv = (vec2<f32>(gid.xy) + vec2<f32>(0.5)) / vec2<f32>(dims);
    let k = clamp(u.intensity, 0.0, 1.0);
    let orig = sample_src(uv);

    // Optional regional mask when p6 > 0 && p7 > 0 (e.g. mosaic / blur privacy box)
    if (u.p6 > 0.001 && u.p7 > 0.001) {
        let rx0 = u.p4 - u.p6 * 0.5;
        let rx1 = u.p4 + u.p6 * 0.5;
        let ry0 = u.p5 - u.p7 * 0.5;
        let ry1 = u.p5 + u.p7 * 0.5;
        if (uv.x < rx0 || uv.x > rx1 || uv.y < ry0 || uv.y > ry1) {
            textureStore(dst_tex, vec2<i32>(gid.xy), orig);
            return;
        }
    }

    var out_px = orig;

    if (u.fx_kind == 0u) {
        // 0: Mosaic (p0 = blockSize in px on 1080p ref when >= 1.0)
        var cells_y = max(4.0, mix(120.0, 10.0, k));
        if (u.p0 >= 1.0) {
            let block_frac = clamp(u.p0 / 1080.0, 0.004, 0.25) * (0.4 + 0.9 * k);
            cells_y = max(4.0, 1.0 / block_frac);
        }
        let cells_x = max(4.0, cells_y * u.aspect);
        let q_uv = (floor(uv * vec2<f32>(cells_x, cells_y)) + vec2<f32>(0.5)) / vec2<f32>(cells_x, cells_y);
        out_px = sample_src(q_uv);
    } else if (u.fx_kind == 1u) {
        // 1: Gaussian Blur (p2 = radius px on 1080p ref when >= 0.0)
        let r = select(max(0.001, k * 0.045), clamp(u.p2 / 1080.0, 0.0, 0.12) * max(0.25, k), u.p2 >= 0.0);
        let b1 = blur13(uv, r * 0.5);
        let b2 = blur13(uv, r);
        out_px = mix(b1, b2, 0.65);
    } else if (u.fx_kind == 2u) {
        // 2: Magnifier (p0=cx, p1=cy, p2=radius, p3=zoom)
        let center = vec2<f32>(
            select(0.5, clamp(u.p0, 0.0, 1.0), u.p0 >= 0.0),
            select(0.5, clamp(u.p1, 0.0, 1.0), u.p1 >= 0.0)
        );
        let rad = select(0.22, clamp(u.p2, 0.04, 0.48), u.p2 >= 0.0);
        let zoom = select(1.0 + k * 2.2, clamp(u.p3, 1.05, 6.0), u.p3 >= 1.0);
        let dv = vec2<f32>((uv.x - center.x) * u.aspect, uv.y - center.y);
        let dist = length(dv);
        if (dist < rad) {
            let norm_d = dist / max(rad, 1e-4);
            let lens_s = mix(1.0 / zoom, 1.0, norm_d * norm_d * 0.25);
            let muv = center + (uv - center) * lens_s;
            var px = sample_src(muv);
            let rim = smoothstep(rad * 0.88, rad, dist);
            px = vec4<f32>(mix(px.rgb, vec3<f32>(0.95, 0.97, 1.0), rim * 0.45), px.a);
            out_px = px;
        }
    } else if (u.fx_kind == 3u) {
        // 3: Luma Key (p0=threshold, p1=feather, p3=invert)
        let l = luma709(orig.rgb);
        let thresh = select(clamp(k * 0.65, 0.01, 0.99), clamp(u.p0, 0.0, 1.0), u.p0 >= 0.0);
        let feather = select(0.12, clamp(u.p1, 0.005, 0.5), u.p1 >= 0.0);
        let keep = smoothstep(thresh - feather * 0.5, thresh + feather * 0.5, l);
        let ka = select(keep, 1.0 - keep, u.p3 > 0.5);
        out_px = vec4<f32>(orig.rgb, orig.a * ka);
    } else if (u.fx_kind == 4u) {
        // 4: Handheld Shake (p0=frequency, p1=amplitude)
        let freq = select(1.0, clamp(u.p0 / 2.4, 0.2, 5.0), u.p0 >= 0.0);
        let amp = select(0.032 * k, clamp(u.p1, 0.0, 0.12) * max(0.3, k * 1.5), u.p1 >= 0.0);
        let t = (u.time_sec + 1.37) * freq;
        let ox = (sin(t * 7.3) * 0.55 + sin(t * 17.9 + 1.1) * 0.30 + cos(t * 31.4) * 0.15) * amp;
        let oy = (cos(t * 6.1 + 0.7) * 0.55 + sin(t * 14.7 + 2.3) * 0.30 + sin(t * 27.1) * 0.15) * amp;
        let zoom_pad = 1.0 / (1.0 + amp * 2.5);
        let suv = (uv - vec2<f32>(0.5)) * zoom_pad + vec2<f32>(0.5 + ox, 0.5 + oy);
        out_px = sample_src(suv);
    } else if (u.fx_kind == 5u) {
        // 5: Tilt Shift (p1=focus_y / focusY, p2=band / bandWidth)
        let focus_y = select(0.5, clamp(u.p1, 0.0, 1.0), u.p1 >= 0.0);
        let band = select(0.16, clamp(u.p2, 0.02, 0.45), u.p2 >= 0.0);
        let blur_w = smoothstep(band, band + 0.25, abs(uv.y - focus_y));
        let blurred = blur13(uv, k * 0.036 * blur_w);
        let l = luma709(blurred.rgb);
        let sat = mix(vec3<f32>(l), blurred.rgb, 1.0 + 0.18 * k);
        out_px = vec4<f32>(clamp(sat, vec3<f32>(0.0), vec3<f32>(1.0)), orig.a);
    } else if (u.fx_kind == 6u) {
        // 6: Glow / Bloom (p0=threshold, p2=radius px)
        let thresh = select(0.45, clamp(u.p0, 0.05, 0.95), u.p0 >= 0.0);
        let rad = select(0.012 + k * 0.025, clamp(u.p2 / 1080.0, 0.004, 0.08), u.p2 >= 0.0);
        let b = blur13(uv, rad);
        let hi = max(b.rgb - vec3<f32>(thresh), vec3<f32>(0.0)) * 1.85;
        let rgb = 1.0 - (1.0 - orig.rgb) * (1.0 - clamp(hi * k * 1.15, vec3<f32>(0.0), vec3<f32>(0.95)));
        out_px = vec4<f32>(clamp(rgb, vec3<f32>(0.0), vec3<f32>(1.0)), orig.a);
    } else if (u.fx_kind == 7u) {
        // 7: Glitch (p0=slices, p1=jitter)
        let slices = select(28.0, clamp(u.p0, 4.0, 80.0), u.p0 >= 1.0);
        let jit_amp = select(0.11 * k, clamp(u.p1, 0.0, 0.25) * max(0.4, k * 2.0), u.p1 >= 0.0);
        let band_id = floor(uv.y * slices);
        let n1 = hash12(vec2<f32>(band_id, floor(u.time_sec * 18.0) + 3.0));
        let jitter = select(0.0, (n1 - 0.5) * jit_amp, n1 > 0.55);
        let split = (0.008 + 0.026 * k) * select(0.5, 1.4, n1 > 0.72);
        let r = sample_src(vec2<f32>(uv.x + jitter + split, uv.y)).r;
        let g = sample_src(vec2<f32>(uv.x + jitter, uv.y)).g;
        let b = sample_src(vec2<f32>(uv.x + jitter - split, uv.y)).b;
        let scan = 1.0 - 0.12 * k * (0.5 + 0.5 * sin(uv.y * f32(dims.y) * 1.57));
        out_px = vec4<f32>(clamp(vec3<f32>(r, g, b) * scan, vec3<f32>(0.0), vec3<f32>(1.0)), orig.a);
    } else if (u.fx_kind == 8u) {
        // 8: RGB Split (p0=angle degrees, p1=offset UV)
        let ang = select(0.0, u.p0, u.p0 > -361.0) * 0.01745329;
        let mag = select(0.004 + 0.028 * k, clamp(u.p1, 0.0, 0.08) * max(0.3, k * 1.5), u.p1 >= 0.0);
        let dir = vec2<f32>(cos(ang), sin(ang)) * mag;
        let r = sample_src(uv + dir).r;
        let g = orig.g;
        let b = sample_src(uv - dir).b;
        out_px = vec4<f32>(r, g, b, orig.a);
    } else if (u.fx_kind == 9u) {
        // 9: Light Leak (p0=warmth, p2=spread)
        let warmth = select(0.75, clamp(u.p0, 0.0, 1.0), u.p0 >= 0.0);
        let spread = select(0.45, clamp(u.p2, 0.1, 1.0), u.p2 >= 0.0);
        let falloff = mix(7.0, 2.2, spread);
        let drift = 0.12 * sin(u.time_sec * 0.9);
        let d1 = length((uv - vec2<f32>(0.15 + drift, 0.25)) * vec2<f32>(1.0, 0.75));
        let d2 = length((uv - vec2<f32>(0.88 - drift, 0.72)) * vec2<f32>(1.1, 0.8));
        let c1 = mix(vec3<f32>(0.95, 0.65, 0.45), vec3<f32>(1.0, 0.44, 0.10), warmth);
        let g1 = exp(-d1 * d1 * falloff) * c1;
        let g2 = exp(-d2 * d2 * (falloff + 0.5)) * vec3<f32>(0.95, 0.22, 0.52);
        let leak = clamp((g1 + g2) * k * 0.92, vec3<f32>(0.0), vec3<f32>(0.95));
        let screen_rgb = 1.0 - (1.0 - orig.rgb) * (1.0 - leak);
        out_px = vec4<f32>(clamp(screen_rgb, vec3<f32>(0.0), vec3<f32>(1.0)), orig.a);
    } else if (u.fx_kind == 10u) {
        // 10: Film Grain (p0=size, p1=roughness)
        let grain_sz = select(1.0, clamp(u.p0, 0.5, 4.0), u.p0 >= 0.2);
        let rough = select(0.5, clamp(u.p1, 0.1, 1.5), u.p1 >= 0.0);
        let frame_seed = floor(u.time_sec * 24.0) + 1.0;
        let cell = floor(vec2<f32>(gid.xy) / grain_sz);
        let n = (hash12(cell + vec2<f32>(frame_seed * 19.3, frame_seed * 7.7)) - 0.5) * 2.0;
        let l = luma709(orig.rgb);
        let mid_w = 0.35 + 0.65 * (4.0 * l * (1.0 - l));
        let grain = n * (0.14 + 0.10 * rough) * k * mid_w;
        out_px = vec4<f32>(clamp(orig.rgb + vec3<f32>(grain), vec3<f32>(0.0), vec3<f32>(1.0)), orig.a);
    } else if (u.fx_kind == 11u) {
        // 11: Vignette (p2=radius, p1=softness)
        let r_inner = select(0.32, clamp(u.p2 * 0.55, 0.10, 0.70), u.p2 >= 0.0);
        let soft = select(0.54, clamp(u.p1, 0.08, 0.85), u.p1 >= 0.0);
        let d = length((uv - vec2<f32>(0.5)) * vec2<f32>(1.15, 1.0));
        let vig = 1.0 - smoothstep(r_inner, r_inner + soft, d) * k * 0.88;
        out_px = vec4<f32>(orig.rgb * vig, orig.a);
    } else if (u.fx_kind == 12u) {
        // 12: Duotone (p2=hueShadow deg, p3=hueHighlight deg)
        let l = clamp(luma709(orig.rgb), 0.0, 1.0);
        let sh_col = select(vec3<f32>(0.08, 0.16, 0.38), hsv_to_rgb_fx(u.p2, 0.78, 0.36), u.p2 >= 0.0);
        let hi_col = select(vec3<f32>(0.98, 0.72, 0.28), hsv_to_rgb_fx(u.p3, 0.70, 0.96), u.p3 >= 0.0);
        let duo = mix(sh_col, hi_col, smoothstep(0.05, 0.95, l));
        out_px = vec4<f32>(mix(orig.rgb, duo, k), orig.a);
    } else if (u.fx_kind == 13u) {
        // 13: Fisheye (p0=curvature)
        let p = (uv - vec2<f32>(0.5)) * 2.0;
        let r2 = dot(p, p);
        let dist_k = select(k * 0.55, clamp(u.p0, 0.0, 1.5) * max(0.3, k * 1.2), u.p0 >= 0.0);
        let warped = p * (1.0 + dist_k * r2) / (1.0 + dist_k * 0.5);
        let fuv = warped * 0.5 + vec2<f32>(0.5);
        if (fuv.x < 0.0 || fuv.x > 1.0 || fuv.y < 0.0 || fuv.y > 1.0) {
            out_px = vec4<f32>(0.0, 0.0, 0.0, 0.0);
        } else {
            out_px = sample_src(fuv);
        }
    } else if (u.fx_kind == 14u) {
        // 14: Clarity (p2=radius px)
        let rad = select(0.018, clamp(u.p2 / 1080.0, 0.004, 0.06), u.p2 >= 0.0);
        let low_f = blur13(uv, rad);
        let detail = orig.rgb - low_f.rgb;
        let l = luma709(orig.rgb);
        let mid_w = 0.25 + 0.75 * (4.0 * l * (1.0 - l));
        let rgb = orig.rgb + detail * (1.35 * k * mid_w);
        out_px = vec4<f32>(clamp(rgb, vec3<f32>(0.0), vec3<f32>(1.0)), orig.a);
    } else if (u.fx_kind == 15u) {
        // 15: Posterize (p0=levels 2..32)
        let levels = select(max(2.0, floor(mix(16.0, 3.0, k))), clamp(floor(u.p0), 2.0, 32.0), u.p0 >= 2.0);
        let q = floor(orig.rgb * levels + vec3<f32>(0.5)) / levels;
        out_px = vec4<f32>(mix(orig.rgb, clamp(q, vec3<f32>(0.0), vec3<f32>(1.0)), clamp(k * 1.25, 0.0, 1.0)), orig.a);
    } else if (u.fx_kind == 16u) {
        // 16: Halation (p0=threshold, p2=spread px)
        let thresh = select(0.58, clamp(u.p0, 0.10, 0.96), u.p0 >= 0.0);
        let rad = select(0.016 + k * 0.022, clamp(u.p2 / 1080.0, 0.004, 0.07), u.p2 >= 0.0);
        let b = blur13(uv, rad);
        let bright = max(luma709(b.rgb) - thresh, 0.0) * 2.4;
        let halo = vec3<f32>(1.0, 0.24, 0.08) * bright * k;
        out_px = vec4<f32>(clamp(orig.rgb + halo, vec3<f32>(0.0), vec3<f32>(1.0)), orig.a);
    } else if (u.fx_kind == 17u) {
        // 17: Sharpen (p2=radius px)
        let step_px = select(1.0, clamp(u.p2, 0.5, 4.0), u.p2 >= 0.25);
        let tx = step_px / max(1.0, f32(dims.x));
        let ty = step_px / max(1.0, f32(dims.y));
        let n_avg = (sample_src(uv + vec2<f32>(tx, 0.0)).rgb +
                     sample_src(uv - vec2<f32>(tx, 0.0)).rgb +
                     sample_src(uv + vec2<f32>(0.0, ty)).rgb +
                     sample_src(uv - vec2<f32>(0.0, ty)).rgb) * 0.25;
        let diff = clamp(orig.rgb - n_avg, vec3<f32>(-0.25), vec3<f32>(0.25));
        out_px = vec4<f32>(clamp(orig.rgb + diff * (2.4 * k), vec3<f32>(0.0), vec3<f32>(1.0)), orig.a);
    }

    textureStore(dst_tex, vec2<i32>(gid.xy), out_px);
}
