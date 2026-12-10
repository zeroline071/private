# Markdown 阅读器 测试文档

这是一个用于验证 **md_reader** 渲染效果的示例文档。支持中文排版、*斜体*、**粗体**、~~删除线~~ 和 [链接](https://example.com)。

## 二级标题

### 列表

- 无序列表项 1
- 无序列表项 2
  - 嵌套项
- 无序列表项 3

1. 有序列表项
2. 第二项
3. 第三项

### 任务列表

- [x] 已完成任务
- [ ] 未完成任务

### 引用

> 这是一段引用文字。
> 引用可以有多行。

### 代码块

```c
#include <stdio.h>
int main(void) {
    printf("Hello, Markdown!\n");
    return 0;
}
```

```python
def greet(name):
    print(f"Hello, {name}!")
```

行内代码：`console.log('hi')`。

### 表格

| 功能 | 状态 | 备注 |
| --- | --- | --- |
| 基础渲染 | ✅ | 标题/列表/表格 |
| 代码高亮 | ✅ | highlight.js |
| 数学公式 | ✅ | KaTeX |
| 流程图 | ✅ | Mermaid |

### 数学公式

行内公式：$E = mc^2$。

块级公式：

$$
\int_{0}^{\infty} e^{-x^2}\,dx = \frac{\sqrt{\pi}}{2}
$$

### 流程图

```mermaid
flowchart TD
    A[打开 md 文件] --> B{是否支持?}
    B -->|是| C[渲染阅读]
    B -->|否| D[提示错误]
    C --> E[目录大纲]
```

## 结语

至此测试结束。
