let surface,context;

self.onmessage=({data})=>{
 if(data.surface){
  surface=data.surface;
  context=surface.getContext('2d');
  if(!context)throw Error('The Orbit orb could not open its canvas.');
  return;
 }
 const {width,height,pixelWidth,pixelHeight,color,time}=data;
 if(surface.width!==pixelWidth||surface.height!==pixelHeight){
  surface.width=pixelWidth;
  surface.height=pixelHeight;
 }
 context.setTransform(pixelWidth/width,0,0,pixelHeight/height,0,0);
 renderOrbitOrb(context,width,height,color,time);
 self.postMessage(null);
};
