// 线上版本号和页面打开时的不一样，说明部署了新版本。拿不到（断网、接口出错）时不提示
export function isNewVersion(loaded: string | undefined, latest: string | undefined | null): boolean {
  return Boolean(loaded && latest && latest !== loaded);
}
