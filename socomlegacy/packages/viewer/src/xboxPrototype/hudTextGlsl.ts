/** Browser adaptation. WebGL2 counterpart of hudTextNode. Only the glyph batches enter it. */
export const CRISP_FRAGMENT = `
uniform int crispGlyph;
vec2 gradientAt(vec2 p, vec2 delta) {
  vec2 x=vec2(delta.x,0.), y=vec2(0.,delta.y);
  return vec2(texture(bitmap,p+x).a-texture(bitmap,p-x).a,
              texture(bitmap,p+y).a-texture(bitmap,p-y).a);
}

void main() {
  vec4 t=texture(bitmap,uv);
  if (crispGlyph==0) { pixel=clamp(t*tint,0.,1.); return; }
  vec2 tx=1./vec2(textureSize(bitmap,0));
  vec2 x=vec2(tx.x*.8,0.), y=vec2(0.,tx.y*.8);
  vec4 a=texture(bitmap,uv+x), b=texture(bitmap,uv-x), c=texture(bitmap,uv+y), d=texture(bitmap,uv-y);
  vec2 grad=vec2(a.a-b.a,c.a-d.a);
  // The markings inside opaque buttons live in RGB. Bound the contrast by the local colour range.
  if (crispGlyph==2) {
    vec4 low=min(min(a,b),min(c,d)), high=max(max(a,b),max(c,d));
    vec3 mean=(a.rgb+b.rgb+c.rgb+d.rgb)*.25;
    vec3 detail=clamp(t.rgb+(t.rgb-mean)*.55,min(t.rgb,low.rgb),max(t.rgb,high.rgb));
    t.rgb=mix(t.rgb,detail,smoothstep(.5,1.,min(t.a,low.a)));
  }
  float amplitude=length(grad);
  vec2 n=grad/max(amplitude,.0001);
  float slope=min(abs(n.x),abs(n.y));
  float original=clamp((t.a-.5)*1.55+.5,0.,1.);

  // Fit the half-opacity contour with four bilinear samples of a cubic B-spline.
  vec2 loc=uv/tx-.5;
  vec2 f=fract(loc), r=1.-f;
  vec2 w0=r*r*r/6., w1=(4.-6.*f*f+3.*f*f*f)/6.;
  vec2 w3=f*f*f/6., w2=(4.-6.*r*r+3.*r*r*r)/6.;
  vec2 lo=w0+w1, hi=w2+w3;
  vec2 start=(floor(loc)+.5-w0/lo)*tx;
  vec2 end=(floor(loc)+1.5+w3/hi)*tx;
  float sw=texture(bitmap,start).a, se=texture(bitmap,vec2(end.x,start.y)).a;
  float nw=texture(bitmap,vec2(start.x,end.y)).a, ne=texture(bitmap,end).a;
  float fitted=mix(mix(sw,se,hi.x),mix(nw,ne,hi.x),hi.y);
  float edge=(fitted-.5)*mix(1.02,1.3,smoothstep(.42,1.,amplitude));
  float candidate=clamp(edge*1.55+.5,0.,1.);
  float mask=smoothstep(.025,.21,slope)*smoothstep(.12,.62,amplitude);

  // Where the edge turns or ends, preserve corners with four subpixel taps.
  vec2 tangent=vec2(-n.y,n.x)*tx*1.22;
  vec2 g1=gradientAt(uv+tangent,tx*.75), g2=gradientAt(uv-tangent,tx*.75);
  float len1=length(g1), len2=length(g2);
  float straight=dot(g1,g2)/max(len1*len2,.0001);
  float continuity=smoothstep(.12,.90,straight)*smoothstep(.08,.41,min(len1,len2));
  vec2 px=min(fwidth(uv)*.17,tx*.39);
  vec2 offset=vec2(px.x,-px.y);
  vec4 taps=vec4(texture(bitmap,uv+px).a,texture(bitmap,uv-px).a,texture(bitmap,uv+offset).a,texture(bitmap,uv-offset).a);
  float subpixel=dot(clamp((taps-.5)*1.55+.5,0.,1.),vec4(.25));
  float reference=mix(original,subpixel,smoothstep(.035,.31,slope)*smoothstep(.18,.65,amplitude));
  t.a=mix(mix(original,candidate,mask),reference,1.-continuity);
  pixel=clamp(t*tint,0.,1.);
}`;
