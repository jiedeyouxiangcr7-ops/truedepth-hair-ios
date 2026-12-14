#include <metal_stdlib>
#include <RealityKit/RealityKit.h>
using namespace metal;

// custom_parameter = [angle, detached, transition, night].
// For outgoing panels transition runs 0 -> -1 (fade). For the selected
// panel it runs 0 -> 1 (flatten), then 1 -> 2 (enlarge).
constant float arc = M_PI_F / 6.0f;
constant float radius = 1.205f;

[[visible]]
void hairXCurve(realitykit::geometry_parameters params) {
    float4 state = params.uniforms().custom_parameter();
    float3 original = params.geometry().model_position();
    float2 p = original.xy * (1.0f + 0.28f * state.y);
    float a = p.x * arc;
    // At either end, the two adjacent panes meet on the same cylinder.
    // The mesh's +Z faces the man. The sides curve toward him.
    float3 bent = float3(sin(a) / arc, p.y, (1.0f - cos(a)) / arc);
    float3 position = mix(bent, float3(p, 0), saturate(state.z));
    params.geometry().set_model_position_offset(position - original);
}

static inline float roundRect(float2 point, float2 extent, float r) {
    float2 q = abs(point) - extent + r;
    return min(max(q.x, q.y), 0.0f) + length(max(q, 0.0f)) - r;
}

[[visible]]
void hairXWindow(realitykit::surface_parameters params) {
    constexpr sampler samplePhoto(coord::normalized, address::clamp_to_edge,
                                   filter::linear, mip_filter::linear);
    float4 state = params.uniforms().custom_parameter();
    float angle = state.x, detached = state.y, night = state.w;
    float fade = saturate(1.0f + state.z), opening = saturate(state.z - 1.0f);
    float2 size = mix(float2(radius * arc, 0.51f), float2(1.61f, 1.018f), opening);
    float2 coord = (params.geometry().uv0() - 0.5f) * (1.0f + 0.28f * detached);
    float phase = angle + coord.x * arc;
    float2 p = coord * size;
    float m = min(size.x, size.y);
    float edge = (abs(p.y) - size.y * 0.5f) / m;
    float d = mix(edge, roundRect(p, size * 0.5f, m * mix(0.132f, 0.093f, opening)) / m, detached);
    float px = max(fwidth(d), 0.0012f);
    float outer = 1.0f - smoothstep(-px * 0.64f, px * 0.54f, d);
    float bevel = mix(0.044f, 0.034f, opening);
    float2 inset = m * float2(mix(0.026f, bevel, detached), bevel);
    float photo = roundRect(p, size * 0.5f - inset, m * mix(0.083f, 0.059f, opening)) / m;
    float inside = 1.0f - smoothstep(-0.55f * px, 0.55f * px, photo);

    // Preserve the portrait aspect while the small tile opens into a wide window.
    // Extend only the studio backdrop in the margins. CGImage rows start at the top.
    float2 loc = p / (size - 2.0f * m * bevel);
    loc.x *= mix(1.12f, 1.38f, opening);
    loc.y = loc.y * mix(0.745f, 0.785f, opening) + mix(0.125f, 0.105f, opening);
    float2 uv = clamp(float2(loc.x + 0.5f, 0.5f - loc.y), 0.006f, 0.994f);
    auto portrait = params.textures().custom();
    float3 rgb = float3(portrait.sample(samplePhoto, uv).rgb);
    float3 skyRow = float3(portrait.sample(samplePhoto, float2(uv.x, 0.08f)).rgb);
    rgb = mix(rgb, skyRow, smoothstep(0.42f, 0.55f, abs(loc.x)) * 0.95f);

    // The observer is behind the near arc. Let the figure show through the
    // back of the glass, without rotating any portrait to follow the camera.
    float back = 1.0f - smoothstep(-0.31f, -0.24f, cos(phase));
    float gray = dot(rgb, float3(0.22f, 0.69f, 0.09f));
    rgb = mix(rgb, float3(gray), 0.10f + 0.11f * (1.0f - opening) + 0.38f * back);
    float3 sky = mix(float3(0.66f, 0.79f, 1.0f), float3(0.08f, 0.21f, 0.59f), night);
    rgb = mix(rgb, sky, mix(0.023f + 0.15f * back, 0.004f, opening));
    rgb *= 1.0f - night * (0.15f + 0.36f * back) * (1.0f - opening);
    float diag = dot(coord, float2(0.84f, 0.58f));
    float gloss = powr(saturate(1.0f - abs(diag - 0.48f * sin(angle + 1.3f)) * 0.94f), 8.0f);
    rgb += float3(0.064f, 0.082f, 0.11f) * gloss * (1.0f - opening * 0.76f);

    float rim = 0.5f + 0.5f * cos(phase * 4.0f + coord.y * 1.48f);
    float glint = 0.5f + 0.5f * cos(4.0f * atan2(p.y, p.x) + angle * 0.9f - 0.8f);
    rim = mix(rim, glint * glint, detached);
    float3 base = mix(float3(0.35f, 0.51f, 0.81f), float3(0.04f, 0.12f, 0.31f), night);
    float3 glass = mix(base, float3(0.95f, 1.0f, 1.0f), 0.12f + 0.76f * rim) + 0.085f * gloss;
    float lip = 1.0f - smoothstep(0.003f, 0.003f + max(0.006f, px), abs(d + 0.008f));
    float line = 1.0f - smoothstep(0.002f, 0.003f + px, abs(photo - 0.004f));
    glass = mix(glass, float3(1.0f), max(lip * (0.67f + 0.33f * rim), line * 0.59f));
    float shading = roundRect(p + float2(0.005f, 0.034f) * m, size * 0.5f, m * 0.159f) / m;
    float shadow = exp(-max(shading, 0.0f) * 25.0f) * 0.23f * detached;
    shadow *= 1.0f - smoothstep(0.55f, 0.64f, max(abs(coord.x), abs(coord.y)));
    float alpha = mix(mix(0.61f, 0.91f, rim), mix(0.97f, 0.64f, back), inside);
    alpha = max(mix(alpha, 0.99f, opening), lip * 0.94f);
    float3 tint = mix(float3(0.025f, 0.08f, 0.26f), float3(0.0f, 0.004f, 0.02f), night);
    float3 color = mix(tint, mix(glass, rgb, inside), outer);
    params.surface().set_emissive_color(half3(color));
    params.surface().set_opacity(half(fade * mix(shadow, alpha, outer)));
}

// A planar glass window with a transparent perimeter. The contact sheet
// is sampled per mesh, in reading order. No shared opaque surface.
// custom_parameter = [index, seconds since entry, product scale, night].
[[visible]]
void hairXEyewear(realitykit::surface_parameters params) {
    constexpr sampler sampleFrame(coord::normalized, address::clamp_to_edge,
                                   filter::linear, mip_filter::linear);
    float4 state = params.uniforms().custom_parameter();
    float row = floor(state.x * 0.25f);
    float2 slot = float2(state.x - row * 4.0f, row);
    float night = state.w;
    float fade = smoothstep(0.0f, 0.285f, state.y);
    float glint = smoothstep(0.0f, 0.14f, state.y) * (1.0f - smoothstep(0.14f, 0.485f, state.y));
    float2 coord = (params.geometry().uv0() - 0.5f) * 1.36f;
    float2 dim = float2(0.645f / 0.469f, 1.0f);
    float2 p = coord * dim;
    float d = roundRect(p, dim * 0.5f, 0.158f);
    float px = max(fwidth(d), 0.0012f);
    float face = 1.0f - smoothstep(-px * 0.63f, px * 0.58f, d);
    float inset = 1.0f - smoothstep(-px * 0.6f, px * 0.45f, d + 0.041f);
    float2 cell = p / (dim.x - 0.082f) * float2(1.0f, -1.5f) / max(0.7f, state.z);
    cell += float2(0.5f, 0.55f - 0.035f * row);
    float2 uv = (slot + clamp(cell, 0.018f, 0.982f)) / float2(4.0f, 3.0f);
    float3 src = float3(params.textures().custom().sample(sampleFrame, uv).rgb);
    // The app loads this one sRGB texture as .color. Work in linear light.
    float lum = dot(src, float3(0.2126f, 0.7152f, 0.0722f));
    float paper = smoothstep(0.33f, 0.814f, lum);
    float3 ice = mix(float3(0.861f, 0.91f, 0.986f), float3(0.53f, 0.66f, 0.894f), night);
    float3 photo = mix(src, ice + (src - 0.83f) * 0.93f, paper * 0.9f);
    photo -= float3(0.075f, 0.074f, 0.066f) * smoothstep(0.03f, 0.41f, lum)
          * (1.0f - smoothstep(0.48f, 0.84f, lum));
    photo += float3(0.045f, 0.059f, 0.078f) * paper * (0.27f + coord.y);
    float streak = powr(saturate(1.0f - abs(coord.x - 0.49f * coord.y + 0.29f - 0.07f * slot.x)), 9.0f);
    float reflection = 0.5f + 0.5f * cos(4.0f * atan2(p.y, p.x) + slot.x * 0.34f - 1.03f);
    reflection *= reflection;
    float3 edge = mix(float3(0.35f, 0.54f, 0.84f), float3(0.026f, 0.095f, 0.307f), night);
    float3 glass = mix(edge, float3(0.96f, 1.0f, 1.0f), 0.19f + 0.80f * reflection);
    float rim = 1.0f - smoothstep(0.003f, 0.006f + px, abs(d + 0.011f));
    glass = mix(glass, float3(1.0f), 0.89f * rim);
    float3 color = mix(glass, photo, inset);
    color += float3(0.10f, 0.13f, 0.16f) * streak * (0.19f + glint * 1.7f + paper * 0.47f);
    color += glint * float3(0.11f, 0.15f, 0.19f);
    float shade = roundRect(p + float2(0.01f, 0.058f), dim * 0.5f, 0.18f);
    float shadow = exp(-max(shade, 0.0f) * 14.0f) * (0.225f + 0.16f * night);
    shadow *= 1.0f - smoothstep(0.57f, 0.68f, max(abs(coord.x), abs(coord.y)));
    float3 back = mix(float3(0.015f, 0.064f, 0.223f), float3(0.001f, 0.006f, 0.031f), night);
    float opacity = mix(0.78f + 0.2f * reflection, 0.995f - 0.078f * paper, inset);
    params.surface().set_emissive_color(half3(saturate(mix(back, color, face))));
    params.surface().set_opacity(half(fade * mix(shadow, opacity, face)));
}

[[visible]]
void hairXFootprint(realitykit::surface_parameters params) {
    float2 p = params.geometry().uv0() - 0.5f;
    float2 feet = float2(p.x - 0.048f, abs(p.y) - 0.102f);
    float wide = 0.30f * exp(-24.0f * dot(p, p));
    float contact = 0.62f * exp(-dot(feet * feet, float2(155.0f, 940.0f)));
    params.surface().set_emissive_color(half3(0.009h, 0.029h, 0.093h));
    params.surface().set_opacity(half(wide + contact));
}
