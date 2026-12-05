/** 主站进程环境：NODE_ENV 由启动模式决定，其余变量原样继承。端口在 start.mjs 里校验。 */
export function appEnvironment(source, { development }) {
  return { ...source, NODE_ENV: development ? 'development' : 'production' };
}
