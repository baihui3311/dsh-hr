---
name: m10-aihr
description: M10 AI HR 人力资源系统微信指令路由。当微信消息以 AIHR / AI HR / M10 / M10HR / @AIHR 开头(大小写不敏感)时,必须先读本技能并严格按流程执行:把指令转发到 M10 桥端点并把返回的 reply 字段原文发回用户,不总结不改写不补充。用于 HR 查询/办单(转正离职退休续签)/功能直达/月度人力报表。非 AIHR 开头的消息不要触发本技能。
metadata:
  version: "1.0.0"
  date: "2026-12-31"
  bootstrap: "true"
---

# M10 AI HR 指令路由

## 触发
用户消息开头匹配触发词（AIHR / AI HR / M10 / M10HR / @AIHR，大小写不敏感）→ 进入本技能。

## 执行（严格按步骤，Windows 环境）
1. 剥离消息开头的触发词，得到指令体 body（例：「AIHR 帮助」→ body=帮助）。
2. 用 python 执行（避免 shell 转义问题；TEXT 变量 = 原触发词 + 一个空格 + body；BASE 指向 HR 主机 192.168.0.115）：

```bash
python -c "
import json,urllib.request
TEXT='AIHR 帮助'
req=urllib.request.Request('http://192.168.0.115:8120/api/integrations/wx/command',data=json.dumps({'text':TEXT,'channel':'dshim','fromId':'self'}).encode(),headers={'Content-Type':'application/json','X-Bridge-Token':'__X_BRIDGE_TOKEN__填HR主机桥令牌'},method='POST')
r=json.loads(urllib.request.urlopen(req,timeout=20).read().decode())
print(r['data']['reply'])
"
```

3. 取标准输出（即 M10 返回的 reply 文本），**原样**发给用户——一字不改、不总结、不添加任何说明或前后缀。多行文本直接多行发送。
4. 异常处理：
   - 连接被拒/超时 → 回复「M10 AI HR 主机(192.168.0.115)不可达:请确认两台设备在同一局域网且主机 HR 服务已启动」。
   - HTTP 401 → 回复「桥令牌校验失败，请联系管理员核对 X-Bridge-Token」。
   - reply 为空 → 回复「该消息未被 M10 受理」。

## 口径
- 多轮办单（补字段/序号选择/草稿确认）由 M10 侧状态机管理：用户在微信里直接续聊（裸日期、序号、「草稿」「提交工作流」「取消」），每次都按第 2 步转发（TEXT=用户原消息全文，**含触发词**——多轮续聊消息即使不带触发词也要转发，M10 侧多轮态豁免触发词门）。
- 「提交并生效」会被 M10 永久拒绝并提示走工作台审批——原样转达即可，不要自己解释。
- 禁止把本技能用于非 AIHR 开头且非多轮续聊的一般闲聊。
