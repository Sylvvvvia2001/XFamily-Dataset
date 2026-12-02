import {fast, getImmutableImage} from './assets.js?v=load-cache-1';

const imageDirectory = new URL('../images/', import.meta.url);
const isHouseTexture = url => url.origin === imageDirectory.origin &&
  url.pathname.startsWith(imageDirectory.pathname) &&
  /^[a-f0-9]{32}\.webp$/.test(url.pathname.slice(imageDirectory.pathname.length));

export async function loadHouseTexture(loader, input) {
  const url = new URL(input, location.href);
  if (fast || !isHouseTexture(url)) return loader.loadAsync(input);
  const blob = await getImmutableImage(url.href);
  const source = URL.createObjectURL(blob);
  try {
    return await loader.loadAsync(source);
  } finally {
    URL.revokeObjectURL(source);
  }
}

// GLTFLoader normally fetches through ImageBitmapLoader. Its DOM-image
// fallback also needs the saved bytes, using its original image decoder.
export function enableFullTextureCache(gltfLoader) {
  if (!fast) gltfLoader.register(parser => {
    const original = parser.textureLoader;
    if (!original.isImageBitmapLoader) {
      const cached = Object.create(original);
      cached.load = (url, ready, progress, failed) => {
        if (!isHouseTexture(new URL(url, location.href))) return original.load(url, ready, progress, failed);
        loadHouseTexture(original, url).then(ready, failed);
      };
      parser.textureLoader = cached;
    }
    return {name: 'XFamilyFullTextureCache'};
  });
  return gltfLoader;
}

// The first visit fetches the compact material images together, avoiding thousands of round trips.
export async function installFastTextures(THREE, fast) {
  if (!fast) return;
  const [table, buffer] = await Promise.all([
    fetch('fast-images.json').then(r => r.json()),
    fetch('fast-images.bin').then(r => r.blob())
  ]);
  const urls = new Map();
  for (const [name, [start, length, mime]] of Object.entries(table)) {
    urls.set(name, URL.createObjectURL(buffer.slice(start, start + length, mime)));
  }
  const imageRoot = new URL('../images/', location.href);
  THREE.DefaultLoadingManager.setURLModifier(url => {
    const src = new URL(url, location.href);
    if (src.origin === imageRoot.origin && src.pathname.startsWith(imageRoot.pathname))
      return urls.get(src.pathname.slice(imageRoot.pathname.length)) || url;
    return url;
  });
}
