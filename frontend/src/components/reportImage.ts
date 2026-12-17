export async function reportImage(file:FormDataEntryValue|null) {
  if(!(file instanceof File)||(!file.name&&!file.size))return undefined;
  try {
    if(!['image/jpeg','image/png'].includes(file.type))throw new Error();
    const bitmap=await createImageBitmap(file);
    try {
      const scale=Math.min(1,900/Math.max(bitmap.width,bitmap.height));
      const canvas=document.createElement('canvas');
      canvas.width=Math.max(1,Math.round(bitmap.width*scale));
      canvas.height=Math.max(1,Math.round(bitmap.height*scale));
      const context=canvas.getContext('2d');
      if(!context)throw new Error();
      context.drawImage(bitmap,0,0,canvas.width,canvas.height);
      const image=canvas.toDataURL('image/jpeg',0.75).split(',')[1];
      if(!image||image.length>700000)throw new Error();
      return image;
    } finally {bitmap.close()}
  } catch {
    throw new Error('Choose a smaller JPEG or PNG.');
  }
}
