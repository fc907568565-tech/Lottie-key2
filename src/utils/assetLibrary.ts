/**
 * 素材仓库 - localStorage 持久化存储
 */

export interface LibraryAsset {
  id: string;
  url: string;
  type: 'image' | 'video';
  prompt: string;
  createdAt: number;
  thumbnail?: string; // 视频暂无缩略图，图片直接用url
}

const STORAGE_KEY = 'lottiekey_asset_library';

export const loadLibrary = (): LibraryAsset[] => {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
};

export const saveLibrary = (assets: LibraryAsset[]): void => {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(assets));
  } catch (e) {
    console.warn('[AssetLibrary] 保存失败:', e);
  }
};

export const addToLibrary = (asset: Omit<LibraryAsset, 'id' | 'createdAt'>): LibraryAsset => {
  const lib= loadLibrary();
  const newAsset: LibraryAsset = {
    ...asset,
    id: `asset_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    createdAt: Date.now(),
  };
  lib.unshift(newAsset);
  saveLibrary(lib);
  return newAsset;
};

export const removeFromLibrary = (id: string): void => {
  const lib = loadLibrary().filter((a) => a.id !== id);
  saveLibrary(lib);
};

export const clearLibrary = (): void => {
  localStorage.removeItem(STORAGE_KEY);
};