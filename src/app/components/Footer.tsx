import Link from 'next/link';
import type { ReactNode } from 'react';

// 页脚 — site-footer / site-footer-container / site-footer-row / social-links 布局
export default function Footer({ children }: { children?: ReactNode }) {
  return (
    <footer className="site-footer">
      <div className="site-footer-container">
        <div className="site-footer-row">
          <div className="site-footer-left">
            <h5>高三：？</h5>
            <div style={{ marginBottom: '0.5rem', fontSize: '0.85rem' }}>
              <Link href="/terms" style={{ color: 'var(--color-text-secondary)', textDecoration: 'none' }}>
                用户协议
              </Link>
              <span style={{ margin: '0 0.5rem', color: 'var(--color-text-tertiary)' }}>|</span>
              <Link href="/privacy" style={{ color: 'var(--color-text-secondary)', textDecoration: 'none' }}>
                隐私政策
              </Link>
              <span style={{ margin: '0 0.5rem', color: 'var(--color-text-tertiary)' }}>|</span>
              {/* 管理公示属于站务信息，入口对所有人保留；/audit 自己校验 core+。 */}
              <Link href="/audit" style={{ color: 'var(--color-text-secondary)', textDecoration: 'none' }}>
                管理公示
              </Link>
              <span style={{ margin: '0 0.5rem', color: 'var(--color-text-tertiary)' }}>|</span>
              {/* 【文档入口在底栏，不在顶栏】文档是「想查的时候才找」的东西，不该占主线
                  导航的一格。内容来自 `content/site-docs/*.md`（见 src/lib/site-docs.ts），
                  现在还没有正文，页面是空态。 */}
              <Link href="/docs" style={{ color: 'var(--color-text-secondary)', textDecoration: 'none' }}>
                文档
              </Link>
            </div>
            {children && <div>{children}</div>}
          </div>
          <div className="site-footer-right">
            <div className="social-links">
              <a href="https://github.com/percipi-yu/gaosan.raricy.com" aria-label="GitHub">
                <span className="icon icon-github" aria-hidden="true"></span>
              </a>
              <a href="/contact" aria-label="联系本站">
                <span className="icon icon-chat-dots_new" aria-hidden="true"></span>
              </a>
              <a href="mailto:wangyaozheng0917@gmail.com" aria-label="Email">
                <span className="icon icon-envelope" aria-hidden="true"></span>
              </a>
            </div>
            {/* 类名是 FooterCopyOverride 的契约：文章 / 剪贴板详情页用它把这一行改成
                「版权归原作者」。**别把链接/图标放进这个 p** —— 覆写是整段 textContent
                替换（会拍平子结构），恢复时也只还原纯文本。 */}
            <p className="footer-copy" style={{ marginTop: '0.5rem' }}>
              © 2026 高三：？. All rights reserved.
            </p>
          </div>
        </div>
      </div>
    </footer>
  );
}
