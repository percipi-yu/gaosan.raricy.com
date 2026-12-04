import type { ReactNode } from 'react';

// 聊天消息正文的「气泡」外壳（只负责内距、圆角与 @ 高亮）。
//
// 聊天气泡皮肤已随装饰系统整体退役：没有 data-bubble 款式，也不再有持有 / 到期判定。
export default function ChatBubble({ mentioned = false, children }: {
  mentioned?: boolean; children: ReactNode;
}) {
  return (
    <div className={`chat-msg__content${mentioned ? ' chat-msg__content--mention' : ''}`}>
      {children}
    </div>
  );
}
