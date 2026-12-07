// OpenEditroom RGBA16Float Linear -> RGBA8 Rec.709 OETF Resolve Shader (WGSL)

@group(0) @binding(0) var hdr_tex : texture_2d<f32>;
@group(0) @binding(1) var dst_tex : texture_storage_2d<rgba8unorm, write>;

fn linear_to_rec709_ch(x : f32) -> f32 {
    let v = clamp(x, 0.0, 1.0);
    return select(1.099 * pow(v, 0.45) - 0.099, 4.5 * v, v < 0.018);
}

@compute @workgroup_size(8, 8, 1)
fn main(@builtin(global_invocation_id) gid : vec3<u32>) {
    let dims = textureDimensions(hdr_tex);
    if (gid.x >= dims.x || gid.y >= dims.y) {
        return;
    }
    let px = textureLoad(hdr_tex, vec2<i32>(gid.xy), 0);
    var rgb = max(px.rgb, vec3<f32>(0.0));
    // C1-continuous soft highlight roll-off above knee = 0.90 (f(0.90)=0.90, f'(0.90)=1.0, asymptotic cap = 1.0)
    let peak = max(rgb.r, max(rgb.g, rgb.b));
    if (peak > 0.90) {
        let rolled = 0.90 + 0.10 * (1.0 - exp(-(peak - 0.90) / 0.10));
        rgb = rgb * (rolled / peak);
    }
    let out_rgb = vec3<f32>(
        linear_to_rec709_ch(rgb.r),
        linear_to_rec709_ch(rgb.g),
        linear_to_rec709_ch(rgb.b)
    );
    textureStore(dst_tex, vec2<i32>(gid.xy), vec4<f32>(out_rgb, clamp(px.a, 0.0, 1.0)));
}
