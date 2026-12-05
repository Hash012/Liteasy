export const localCollectionFolderName = "收藏";

export function isPersonalCloudCollectionEnabled() {
  return import.meta.env.VITE_LITEASY_PERSONAL_CLOUD_COLLECTION === "1";
}
