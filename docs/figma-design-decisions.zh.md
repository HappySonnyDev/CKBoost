# CKBoost 设计冲突核对

2026-12-18 · [Yuqi 交付模块](https://www.figma.com/design/nxsPSskHMjrxLYW8AWTf5N/CKBoost-Redesign?node-id=5711-93578) · [后台更新说明](https://www.figma.com/design/nxsPSskHMjrxLYW8AWTf5N/CKBoost-Redesign?node-id=9828-22653) · [资料更新说明](https://www.figma.com/design/nxsPSskHMjrxLYW8AWTf5N/CKBoost-Redesign?node-id=9828-22662)

Yuqi 已明确三项规则。同一期支持多资产，徽章由用户主动领取，过期提案只在发起人的个人列表和后台保留。

同一角色、同一阶段出现不同要求时，优先使用 Yuqi 交付的 Leaderboard + Tipping 对应模块。该模块没有覆盖的活动流程，按 Reward 的更新说明核对。设计示例中的钱包、数字和名称不能代替实际权限或链上记录。

逐项比对了同名画板、相关角色状态和工程说明。下列数量是需要判断的设计事项，不代表已通过的测试数。新发现的 Onboarding 独立列出。两张榜单全页图沿用本地留存的 Figma 参考图，已用当前节点结构复核。

取舍 7 | 增补 3 | 已明确 3 | 示例 1 | 分场景 6

## Yuqi 已明确的三项规则

依据本次提供的设计答复更新。产品验收进度按各项实测证据单独记录。

- **11　同一期可配置多种奖励，用户可分开领或全部领**　同一期支持积分、CKB 和 UDT 等多种资产。实现复杂时可以先交付 CKB。用户可以分别领取，也可以一次发起全部领取。领取入口的合并不限定底层交易或签名次数。 [个人奖励领取方式](https://www.figma.com/design/nxsPSskHMjrxLYW8AWTf5N/CKBoost-Redesign?node-id=5686-91104)
- **13　用户从 Profile 主动领取 First Quest Win**　公布结果后，首次获胜的用户获得领取资格。用户从自己的 Profile 点击 View claimable badges，再主动领取徽章。首次提交、首次获胜与奖金分别核对。通知系统留作后续设计，本轮不验收通知。 [个人资料入口](https://www.figma.com/design/nxsPSskHMjrxLYW8AWTf5N/CKBoost-Redesign?node-id=3247-18057)
- **15　过期提案只在作者的 My proposals 和后台保留**　已经过审但到期仍未集齐背书的提案，从 Public proposals 隐藏。作者可在自己的 My proposals 查看，管理员可在后台查看。公开搜索和筛选也应排除过期项。获批、发放和过期需按实际状态区分。 [公开与个人提案](https://www.figma.com/design/nxsPSskHMjrxLYW8AWTf5N/CKBoost-Redesign?node-id=5873-7706)

## 取舍

### 01　被拒详情由谁修改（E06 → E07）

「My proposal」旧图没有编辑键。图中登录钱包尾号 9x4k，实际提案人尾号 3m7p，标题和账号身份对不上。

**采用的规则**　按原提案人身份判断。本人看驳回原因和 Edit and resubmit。其他人只能看原因，收款人也没有编辑权。

**验收记录**　已核代码有作者校验。验收时还要直接打开编辑 URL，用非作者验证拦截。

[旧图](https://www.figma.com/design/nxsPSskHMjrxLYW8AWTf5N/CKBoost-Redesign?node-id=9783-35268) · [原作者](https://www.figma.com/design/nxsPSskHMjrxLYW8AWTf5N/CKBoost-Redesign?node-id=9801-124818) · [其他人](https://www.figma.com/design/nxsPSskHMjrxLYW8AWTf5N/CKBoost-Redesign?node-id=9804-19586) · [规则](https://www.figma.com/design/nxsPSskHMjrxLYW8AWTf5N/CKBoost-Redesign?node-id=9828-22653)

### 02　打赏提案的入口与审核队列（C02 / C05 → E06 / E07）

旧后台信息架构把 Proposed by me 和 Review queue 并列。新版把用户的 My proposals 放在前台，后台用审核状态筛选。

**采用的规则**　前台 Public proposals 默认 All，旁边保留 My proposals。管理员从前台进审核队列，后台默认 Needs my review 并显示数量。保留兼容入口不能改变默认页。 按状态筛选时，公开列表始终排除过期项。

**验收记录**　已核默认筛选、搜索和状态组合。展开筛选菜单和收起菜单属于同一规则。

[旧导航](https://www.figma.com/design/nxsPSskHMjrxLYW8AWTf5N/CKBoost-Redesign?node-id=3117-21956) · [我的提案](https://www.figma.com/design/nxsPSskHMjrxLYW8AWTf5N/CKBoost-Redesign?node-id=9783-32254) · [管理员前台](https://www.figma.com/design/nxsPSskHMjrxLYW8AWTf5N/CKBoost-Redesign?node-id=9175-84388) · [新版后台](https://www.figma.com/design/nxsPSskHMjrxLYW8AWTf5N/CKBoost-Redesign?node-id=9801-122875) · [说明](https://www.figma.com/design/nxsPSskHMjrxLYW8AWTf5N/CKBoost-Redesign?node-id=9828-22653)

### 03　审核员的操作权限（C02 → D03）

旧角色说明把 Assigned reviewer 统一描述为可审核批准。新版权限按活动分成 View 和 Edit。

**采用的规则**　只读可查看、导出。已接受 Edit 的审核员可延期、批准、为审批补款、选获奖者和结案。资金操作仍需付款钱包授权。待接受和撤销状态均不能沿用旧权限。

**验收记录**　D02 已走通 Edit 审批和延期。D04 到期后的角色切换仍待实链验收。

[旧角色](https://www.figma.com/design/nxsPSskHMjrxLYW8AWTf5N/CKBoost-Redesign?node-id=3117-21984) · [权限说明](https://www.figma.com/design/nxsPSskHMjrxLYW8AWTf5N/CKBoost-Redesign?node-id=5679-32056) · [只读](https://www.figma.com/design/nxsPSskHMjrxLYW8AWTf5N/CKBoost-Redesign?node-id=4184-6449) · [可编辑](https://www.figma.com/design/nxsPSskHMjrxLYW8AWTf5N/CKBoost-Redesign?node-id=4591-45430) · [结案](https://www.figma.com/design/nxsPSskHMjrxLYW8AWTf5N/CKBoost-Redesign?node-id=5159-39247)

### 04　创建活动和使用模板（B04 / B05 → D01）

旧编辑器有独立 Templates 菜单，使用较长的 Use existing template 和 Save current as template。新稿改变入口位置和文案。

**采用的规则**　没有模板时直接进空白编辑器。有模板时从 Create campaign 选择 Blank campaign 或 From template。编辑器三点菜单提供 Use template 和 Save as template。

**验收记录**　已按新名称复跑模板选择、替换、取消和离开草稿。旧入口不再作为必需控件。

[旧菜单](https://www.figma.com/design/nxsPSskHMjrxLYW8AWTf5N/CKBoost-Redesign?node-id=230-22378) · [三点菜单](https://www.figma.com/design/nxsPSskHMjrxLYW8AWTf5N/CKBoost-Redesign?node-id=4924-3331) · [有模板](https://www.figma.com/design/nxsPSskHMjrxLYW8AWTf5N/CKBoost-Redesign?node-id=5136-60417) · [无模板](https://www.figma.com/design/nxsPSskHMjrxLYW8AWTf5N/CKBoost-Redesign?node-id=5136-60788) · [说明](https://www.figma.com/design/nxsPSskHMjrxLYW8AWTf5N/CKBoost-Redesign?node-id=5678-32045)

### 05　最后审核阶段能否延期（D04 ↔ D06）

旧备注写到进入最终审核就锁定截止时间。延期和退款两份工程说明都明确纠正了这条规则。

**采用的规则**　截止后至结案前仍可延期，保留已通过的提交和草拟奖项。总览和编辑入口都使用活动时区。结案后禁止延期。

**验收记录**　D02 已核对未截止时的延期。D04 已核对过期后的重开交易及管理员刷新，签名者本地成功提示与非空历史另验。

[延期规则](https://www.figma.com/design/nxsPSskHMjrxLYW8AWTf5N/CKBoost-Redesign?node-id=5679-32068) · [退款说明](https://www.figma.com/design/nxsPSskHMjrxLYW8AWTf5N/CKBoost-Redesign?node-id=5679-32092) · [截止总览](https://www.figma.com/design/nxsPSskHMjrxLYW8AWTf5N/CKBoost-Redesign?node-id=4231-22425) · [未结案](https://www.figma.com/design/nxsPSskHMjrxLYW8AWTf5N/CKBoost-Redesign?node-id=4231-22920) · [弹窗](https://www.figma.com/design/nxsPSskHMjrxLYW8AWTf5N/CKBoost-Redesign?node-id=4672-48527) · [已重开](https://www.figma.com/design/nxsPSskHMjrxLYW8AWTf5N/CKBoost-Redesign?node-id=4672-48506)

### 06　还有待审提交时能否显示结果（B06 → D01 / D07）

旧图名写着 Approved，活动标为 Completed 并展示 Campaign results，但同页还有 17 条 Pending review。不能从单个任务审批完成推断整个活动结案。

**采用的规则**　活动截止后先显示 Submissions closed。所有提交已审批才允许发起结案，结案确认后才发布 Results。没有获奖者也要走明确确认。

**验收记录**　验收要区分单个任务没有待审、全活动待审为零和结案交易已确认三个状态。

[旧提交页](https://www.figma.com/design/nxsPSskHMjrxLYW8AWTf5N/CKBoost-Redesign?node-id=1358-26553) · [待结案](https://www.figma.com/design/nxsPSskHMjrxLYW8AWTf5N/CKBoost-Redesign?node-id=5159-39247) · [结案规则](https://www.figma.com/design/nxsPSskHMjrxLYW8AWTf5N/CKBoost-Redesign?node-id=5679-32104) · [无获奖者](https://www.figma.com/design/nxsPSskHMjrxLYW8AWTf5N/CKBoost-Redesign?node-id=5688-33022) · [状态](https://www.figma.com/design/nxsPSskHMjrxLYW8AWTf5N/CKBoost-Redesign?node-id=5678-32045)

### 07　已结案的退款页标签（D01 / D06 / D07）

可退款、已退款两幅示例顶部仍写 Submissions closed，正文却已发布结果。

**采用的规则**　截止但尚未结案显示 Submissions closed。已结案显示 Concluded，提供结果入口。只在结案且有可退余额时开放退款，已赚未领取奖励仍保留。

**验收记录**　链上状态、结果和可退款额要一起核对。后台列表的 Completed 汇总标签不能直接充当结案证明。

[可退款图](https://www.figma.com/design/nxsPSskHMjrxLYW8AWTf5N/CKBoost-Redesign?node-id=5180-86601) · [退款完成图](https://www.figma.com/design/nxsPSskHMjrxLYW8AWTf5N/CKBoost-Redesign?node-id=5180-87046) · [修正规则](https://www.figma.com/design/nxsPSskHMjrxLYW8AWTf5N/CKBoost-Redesign?node-id=5679-32092) · [状态说明](https://www.figma.com/design/nxsPSskHMjrxLYW8AWTf5N/CKBoost-Redesign?node-id=5678-32045) · [结案](https://www.figma.com/design/nxsPSskHMjrxLYW8AWTf5N/CKBoost-Redesign?node-id=5679-32104)

## 增补

### 08　管理员驳回与原作者重提（C05 → E07）

旧版详情已有 Reject proposal，未完整定义原因和重提。新版补上了弹窗、编辑页和重提后的历史。

**采用的规则**　拒绝必须填原因并保留记录。原作者修改标题、收款人、贡献摘要和奖励。重提后回到 Pending review，保留先前的驳回和修订记录。

**验收记录**　代码已限制空原因与非作者修改。验收时同时核对详情历史和管理员队列，不能只看按钮。

[旧详情](https://www.figma.com/design/nxsPSskHMjrxLYW8AWTf5N/CKBoost-Redesign?node-id=3317-25248) · [拒绝弹窗](https://www.figma.com/design/nxsPSskHMjrxLYW8AWTf5N/CKBoost-Redesign?node-id=9801-122727) · [修改](https://www.figma.com/design/nxsPSskHMjrxLYW8AWTf5N/CKBoost-Redesign?node-id=9804-19657) · [重提后](https://www.figma.com/design/nxsPSskHMjrxLYW8AWTf5N/CKBoost-Redesign?node-id=9804-19713) · [新版详情](https://www.figma.com/design/nxsPSskHMjrxLYW8AWTf5N/CKBoost-Redesign?node-id=9801-122972)

### 09　他人资料和贡献者浮层的 Send tip（C04 / C10 → E08）

旧会员资料页缺少直接打赏按钮。新版在他人资料侧栏和贡献者浮层增加入口。自己的资料页继续隐藏该按钮。

**采用的规则**　直接打赏预填姓名和地址，可选 CKB 或支持的 UDT。资产切换同步余额和 MAX，可选留言。未登录时先提示连接钱包。

**验收记录**　未登录时，详情浮层现在直接提示连接。待确认回执只提供查状态，不能用它验收一笔新打赏的下拉框。

[旧会员页](https://www.figma.com/design/nxsPSskHMjrxLYW8AWTf5N/CKBoost-Redesign?node-id=3343-24629) · [新版侧栏](https://www.figma.com/design/nxsPSskHMjrxLYW8AWTf5N/CKBoost-Redesign?node-id=9819-20983) · [浮层](https://www.figma.com/design/nxsPSskHMjrxLYW8AWTf5N/CKBoost-Redesign?node-id=9285-112329) · [直接打赏](https://www.figma.com/design/nxsPSskHMjrxLYW8AWTf5N/CKBoost-Redesign?node-id=9809-128363) · [规则](https://www.figma.com/design/nxsPSskHMjrxLYW8AWTf5N/CKBoost-Redesign?node-id=9828-22662)

### 10　个人动态和打赏成功反馈（C04 / C10 → E08）

旧活动列表只有 Tip received。新稿单独新增 Personal tip received、明细弹窗和发送成功提示。

**采用的规则**　个人转账和社区奖励分开记录。个人打赏明细核实资产、留言、双方身份、交易 ID 和时间。成功后检查提示与回执是否互相遮挡。

**验收记录**　需分别核对发送者和接收者。个人打赏不增加 My profile 的可领取奖励数。

[旧活动列表](https://www.figma.com/design/nxsPSskHMjrxLYW8AWTf5N/CKBoost-Redesign?node-id=3343-24629) · [新版活动](https://www.figma.com/design/nxsPSskHMjrxLYW8AWTf5N/CKBoost-Redesign?node-id=9809-127474) · [新增行](https://www.figma.com/design/nxsPSskHMjrxLYW8AWTf5N/CKBoost-Redesign?node-id=9819-21074) · [收到详情](https://www.figma.com/design/nxsPSskHMjrxLYW8AWTf5N/CKBoost-Redesign?node-id=9819-20995) · [发送成功](https://www.figma.com/design/nxsPSskHMjrxLYW8AWTf5N/CKBoost-Redesign?node-id=9821-20778) · [个人奖励](https://www.figma.com/design/nxsPSskHMjrxLYW8AWTf5N/CKBoost-Redesign?node-id=5679-32117) · [成功提示](https://www.figma.com/design/nxsPSskHMjrxLYW8AWTf5N/CKBoost-Redesign?node-id=9821-21286)

## 已明确

### 11　同一期可配置多种奖励，用户可分开领或全部领（C06 / E01 / D08）

后台新建奖励期只有一个 Reward asset。前台同一奖励期并排展示 Bonus Points、CKB 和 RUSD，分档表也有这三列。 个人奖励页每个来源各有 Claim，标题旁有 Claim all。示例中同一行含两个资产，没有单独画出逐币按钮。

**采用的规则**　同一期支持积分、CKB 和 UDT 等多种资产。实现复杂时可以先交付 CKB。用户可以分别领取，也可以一次发起全部领取。领取入口的合并不限定底层交易或签名次数。

**验收记录**　独立 QA 已用同一 CKB 奖池核对两位获奖者的分配和领取。D08.03 的三资产记录来自任务奖励。仍需验收同一期的多资产配置、分档结算、分别领取和全部领取。

[后台建期](https://www.figma.com/design/nxsPSskHMjrxLYW8AWTf5N/CKBoost-Redesign?node-id=2448-13713) · [后台说明](https://www.figma.com/design/nxsPSskHMjrxLYW8AWTf5N/CKBoost-Redesign?node-id=3352-19538) · [前台已结束](https://www.figma.com/design/nxsPSskHMjrxLYW8AWTf5N/CKBoost-Redesign?node-id=5787-3178) · [分资产奖池](https://www.figma.com/design/nxsPSskHMjrxLYW8AWTf5N/CKBoost-Redesign?node-id=5864-7672) · [分档列](https://www.figma.com/design/nxsPSskHMjrxLYW8AWTf5N/CKBoost-Redesign?node-id=5864-7710) · [榜单说明](https://www.figma.com/design/nxsPSskHMjrxLYW8AWTf5N/CKBoost-Redesign?node-id=9270-112117) · [个人奖励领取方式](https://www.figma.com/design/nxsPSskHMjrxLYW8AWTf5N/CKBoost-Redesign?node-id=5686-91104) · [分项与全部领取](https://www.figma.com/design/nxsPSskHMjrxLYW8AWTf5N/CKBoost-Redesign?node-id=5686-91522)

## 示例

### 12　Fiber guide 示例里的奖励和身份（E07）

同名样例在 Rejected 表格为 100 CKB 加 500 USDI，作者详情为 100 积分加 100 CKB，修改页又有三种奖励。部分示例中的钱包缩写也不同。

**采用的规则**　这些图没有足够证据证明是同一笔、同一版本。以完整的提案 ID、修订号和当时记录的奖励核对，不能用示例金额覆盖真实记录。

**验收记录**　回归要比较同一版本的表格、详情与编辑预填。重提成功后保留历史旧金额。

[被拒列表](https://www.figma.com/design/nxsPSskHMjrxLYW8AWTf5N/CKBoost-Redesign?node-id=9801-122638) · [作者详情](https://www.figma.com/design/nxsPSskHMjrxLYW8AWTf5N/CKBoost-Redesign?node-id=9801-124818) · [修改表单](https://www.figma.com/design/nxsPSskHMjrxLYW8AWTf5N/CKBoost-Redesign?node-id=9804-19657) · [重提](https://www.figma.com/design/nxsPSskHMjrxLYW8AWTf5N/CKBoost-Redesign?node-id=9804-19713) · [事件说明](https://www.figma.com/design/nxsPSskHMjrxLYW8AWTf5N/CKBoost-Redesign?node-id=9278-12983)

## 已明确

### 13　用户从 Profile 主动领取 First Quest Win（C10 / D10 / C06）

老版 First Submission 与新版 First Quest Win 是两个成就。新版按首次获胜触发，但文档把自动发放还是用户主动领取留作开放问题。 待领卡原稿以 Telegram 为例，首胜参照同一主动领取交互。

**采用的规则**　公布结果后，首次获胜的用户获得领取资格。用户从自己的 Profile 点击 View claimable badges，再主动领取徽章。首次提交、首次获胜与奖金分别核对。通知系统留作后续设计，本轮不验收通知。 排名和不排名的获胜者都适用。

**验收记录**　C10.04+07 已验证个人徽章墙跳转。D10.01+08 已核对管理员授权和贡献者脚本补签，+15 验证了授权后的预览。仍需核对同一名获胜者从个人入口查看资格、主动领取和刷新后防重的完整流程。

[首次提交](https://www.figma.com/design/nxsPSskHMjrxLYW8AWTf5N/CKBoost-Redesign?node-id=2711-54645) · [平台成就](https://www.figma.com/design/nxsPSskHMjrxLYW8AWTf5N/CKBoost-Redesign?node-id=3352-19538) · [获胜徽章](https://www.figma.com/design/nxsPSskHMjrxLYW8AWTf5N/CKBoost-Redesign?node-id=5679-32129) · [获胜页面](https://www.figma.com/design/nxsPSskHMjrxLYW8AWTf5N/CKBoost-Redesign?node-id=5068-172434) · [个人资料入口](https://www.figma.com/design/nxsPSskHMjrxLYW8AWTf5N/CKBoost-Redesign?node-id=3247-18057) · [待领徽章示例](https://www.figma.com/design/nxsPSskHMjrxLYW8AWTf5N/CKBoost-Redesign?node-id=2514-18455)

## 分场景

### 14　Granted 后能否继续打赏（C05 / E02 / E03 / E08）

已发放的提案不再显示 Add tip。用户仍可能在贡献者资料或浮层看到 Send tip。

**采用的规则**　只在 Endorsing 阶段接受关联提案的个人打赏。发放后保留历史，独立给个人转账的入口仍有效。

**验收记录**　独立 QA 已在准备、签名前和广播前复核提案状态与收款人。旧弹窗失效、已签回执恢复已做离线回归。若广播后才变更状态，前端无法撤回已发出的交易。

[已发放](https://www.figma.com/design/nxsPSskHMjrxLYW8AWTf5N/CKBoost-Redesign?node-id=6824-9381) · [提案打赏](https://www.figma.com/design/nxsPSskHMjrxLYW8AWTf5N/CKBoost-Redesign?node-id=9162-97716) · [直接打赏](https://www.figma.com/design/nxsPSskHMjrxLYW8AWTf5N/CKBoost-Redesign?node-id=9809-128363) · [规则](https://www.figma.com/design/nxsPSskHMjrxLYW8AWTf5N/CKBoost-Redesign?node-id=9278-12983)

## 已明确

### 15　过期提案只在作者的 My proposals 和后台保留（C05 / E02）

公开列表和管理后台使用相近的表格。旧说明没有清楚区分审核通过、等待背书与到期后的可见范围。

**采用的规则**　已经过审但到期仍未集齐背书的提案，从 Public proposals 隐藏。作者可在自己的 My proposals 查看，管理员可在后台查看。公开搜索和筛选也应排除过期项。获批、发放和过期需按实际状态区分。 发起公开社区提案仍需验证 Telegram，未核验时显示 Verify identity。管理员新增和审核权限另验。

**验收记录**　历史实机的后台过期筛选为零条。需要用同一笔已过期提案，对照公开列表、本人和他人的 My proposals 及后台。

[已核验](https://www.figma.com/design/nxsPSskHMjrxLYW8AWTf5N/CKBoost-Redesign?node-id=5873-7706) · [未核验](https://www.figma.com/design/nxsPSskHMjrxLYW8AWTf5N/CKBoost-Redesign?node-id=9175-84403) · [前台新增](https://www.figma.com/design/nxsPSskHMjrxLYW8AWTf5N/CKBoost-Redesign?node-id=5873-8460) · [后台新增](https://www.figma.com/design/nxsPSskHMjrxLYW8AWTf5N/CKBoost-Redesign?node-id=3185-16062) · [规则](https://www.figma.com/design/nxsPSskHMjrxLYW8AWTf5N/CKBoost-Redesign?node-id=9278-12983)

## 分场景

### 16　榜单领奖与个人奖励中心（D08 / E01）

榜单是选中奖励期的个人分配。My profile 的 Rewards 主要按任务奖励和获奖奖金展示，另有个人打赏动态。

**采用的规则**　只在该钱包有未领取的有效分配时显示 Claim reward。已经领取、没有分配、未达门槛和钱包未连接需要不同状态。主网奖项由组织者另行支付。 参照个人奖励页的分领和全部领取交互，榜单的领取范围只包含所选奖励期内本人尚未领取的分配。

**验收记录**　检查完整钱包身份和期次。不要因登录钱包、榜单排名或示例头像相似就开放领取。

[已结束](https://www.figma.com/design/nxsPSskHMjrxLYW8AWTf5N/CKBoost-Redesign?node-id=5787-3178) · [已领取](https://www.figma.com/design/nxsPSskHMjrxLYW8AWTf5N/CKBoost-Redesign?node-id=5860-6746) · [榜单说明](https://www.figma.com/design/nxsPSskHMjrxLYW8AWTf5N/CKBoost-Redesign?node-id=9270-112117) · [个人领取](https://www.figma.com/design/nxsPSskHMjrxLYW8AWTf5N/CKBoost-Redesign?node-id=5679-32117) · [个人奖励操作](https://www.figma.com/design/nxsPSskHMjrxLYW8AWTf5N/CKBoost-Redesign?node-id=5686-91104)

### 17　发布、批准和结案的资金按钮（B06 / D02 / D05 / D07）

旧流程常见单独的 Launch 或 Approve。新稿根据是否需要预存、是否有缺口、是否有获奖者决定操作。

**采用的规则**　有代币预存才用 Fund & Launch。审批资金不足用 Fund & approve。结案需测试网资金才用 Fund & conclude。补款成功而审批失败后只补审批。

**验收记录**　按资产核对余额、补款和实际费用。仅积分、余额足、无获奖者分别验收，不互相判冲突。 D05 的实际补款弹窗会先打开补款复核，确认到账后再审批。操作提示和签名次数按真实流程核对。

[旧审核](https://www.figma.com/design/nxsPSskHMjrxLYW8AWTf5N/CKBoost-Redesign?node-id=1339-24770) · [发布](https://www.figma.com/design/nxsPSskHMjrxLYW8AWTf5N/CKBoost-Redesign?node-id=5679-32045) · [补款](https://www.figma.com/design/nxsPSskHMjrxLYW8AWTf5N/CKBoost-Redesign?node-id=5679-32080) · [结案](https://www.figma.com/design/nxsPSskHMjrxLYW8AWTf5N/CKBoost-Redesign?node-id=5679-32104)

### 18　欢迎回来和编辑资料（Onboarding / C10 / E08）

当前文件新增独立 Onboarding 页面。四个状态覆盖回访、头像裁剪、钱包确认和保存完成。与已建档用户编辑资料及查看他人的流程不同。

**采用的规则**　保留本人资料编辑，不能把他人页的 Send tip 带到本人页。单列这四个状态补验，不因改名签过一次就勾选全部。

**验收记录**　只核了画板和交互控件。新模块未计入原五页的通过数，未宣称已完成实测。

[回访](https://www.figma.com/design/nxsPSskHMjrxLYW8AWTf5N/CKBoost-Redesign?node-id=15050-10434) · [设置姓名](https://www.figma.com/design/nxsPSskHMjrxLYW8AWTf5N/CKBoost-Redesign?node-id=15050-10618) · [裁剪](https://www.figma.com/design/nxsPSskHMjrxLYW8AWTf5N/CKBoost-Redesign?node-id=15050-7315) · [待签名](https://www.figma.com/design/nxsPSskHMjrxLYW8AWTf5N/CKBoost-Redesign?node-id=15050-7414) · [已保存](https://www.figma.com/design/nxsPSskHMjrxLYW8AWTf5N/CKBoost-Redesign?node-id=15058-6908) · [本人资料](https://www.figma.com/design/nxsPSskHMjrxLYW8AWTf5N/CKBoost-Redesign?node-id=3352-19547) · [资料预览](https://www.figma.com/design/nxsPSskHMjrxLYW8AWTf5N/CKBoost-Redesign?node-id=15050-7598) · [保存反馈](https://www.figma.com/design/nxsPSskHMjrxLYW8AWTf5N/CKBoost-Redesign?node-id=15058-7441)

### 19　社区提案与个人打赏的签名步骤（E04 / E08）

旧版 Direct CKB 稿只显示两步。Yuqi 在 12 月 8 日的评论中明确该稿已过时，社区提案只有一条提交流程。

**采用的规则**　提交社区提案依次请求评论签名、核对 Nostr 描述、签署 CKB 交易、提交到 CKB。个人打赏是独立转账，不套用提案流程。

**验收记录**　已核对交付模块的四张进度稿和前端 ProposalProgress。独立 QA 在本地验证 Nostr 描述，未向公共中继发布。本条不计作新签名或实链通过。

[提案提交](https://www.figma.com/design/nxsPSskHMjrxLYW8AWTf5N/CKBoost-Redesign?node-id=9179-85509) · [评论签名](https://www.figma.com/design/nxsPSskHMjrxLYW8AWTf5N/CKBoost-Redesign?node-id=9177-26730) · [核对描述](https://www.figma.com/design/nxsPSskHMjrxLYW8AWTf5N/CKBoost-Redesign?node-id=9177-26820) · [交易签名](https://www.figma.com/design/nxsPSskHMjrxLYW8AWTf5N/CKBoost-Redesign?node-id=9177-26929) · [提交交易](https://www.figma.com/design/nxsPSskHMjrxLYW8AWTf5N/CKBoost-Redesign?node-id=9177-27056) · [个人打赏](https://www.figma.com/design/nxsPSskHMjrxLYW8AWTf5N/CKBoost-Redesign?node-id=9162-97716) · [Yuqi 的说明](https://www.figma.com/file/nxsPSskHMjrxLYW8AWTf5N#2037204450)

### 20　签名时的步骤反馈（B09 / Onboarding / 管理后台 / 奖励 / 打赏）

**采用的规则**　沿用[创建活动的进度卡](https://www.figma.com/design/nxsPSskHMjrxLYW8AWTf5N/CKBoost-Redesign?node-id=228-9478)。签名前保留必要的金额、收款人或权限核对。进入签名流程后，右下角的卡片展示当前步骤、已完成数和下一步。收起卡片保留当前状态，展开时不发起交易。

**各流程的差别**　个人资料把签名前的预览放在卡片里，取消额外的 Review profile 弹窗。钱包请求发出后才提示签名，需要服务端补签时明确说明无需再次签名。已尝试广播的资料交易可自动查询确认数，恢复一份仅签名的回执仍需主动提交。社区提案按第 19 条展示评论和内容校验步骤。各流程沿用原有的签名、提交和确认条件。

**验收记录**　本地模拟核对了资料进度卡的深浅色、320 像素窄屏、收起与展开，以及多笔进度卡上下排列。自动化测试覆盖拒签、切换账户和回执恢复。本轮未做真实钱包签名或链上广播，不改变原有实链验收结论。

## 核对范围

- [Design system](https://www.figma.com/design/nxsPSskHMjrxLYW8AWTf5N/CKBoost-Redesign?node-id=0-1)
- [Home + Campaign pages](https://www.figma.com/design/nxsPSskHMjrxLYW8AWTf5N/CKBoost-Redesign?node-id=17-2)
- [Admin pages](https://www.figma.com/design/nxsPSskHMjrxLYW8AWTf5N/CKBoost-Redesign?node-id=1384-81497)
  - [Tip proposal settings · Engineering spec](https://www.figma.com/design/nxsPSskHMjrxLYW8AWTf5N/CKBoost-Redesign?node-id=3352-19543)
  - [Overview · Engineering spec](https://www.figma.com/design/nxsPSskHMjrxLYW8AWTf5N/CKBoost-Redesign?node-id=3352-19517)
  - [Campaigns · Engineering spec](https://www.figma.com/design/nxsPSskHMjrxLYW8AWTf5N/CKBoost-Redesign?node-id=3352-19522)
  - [Users · Engineering spec](https://www.figma.com/design/nxsPSskHMjrxLYW8AWTf5N/CKBoost-Redesign?node-id=3352-19527)
  - [Tipping · Engineering spec](https://www.figma.com/design/nxsPSskHMjrxLYW8AWTf5N/CKBoost-Redesign?node-id=3352-19532)
  - [Rewards & Recognition · Engineering spec](https://www.figma.com/design/nxsPSskHMjrxLYW8AWTf5N/CKBoost-Redesign?node-id=3352-19538)
  - [Personal profile · Engineering spec](https://www.figma.com/design/nxsPSskHMjrxLYW8AWTf5N/CKBoost-Redesign?node-id=3352-19547)
- [Reward](https://www.figma.com/design/nxsPSskHMjrxLYW8AWTf5N/CKBoost-Redesign?node-id=4123-96954)
  - [Engineering spec · 00 Start a campaign](https://www.figma.com/design/nxsPSskHMjrxLYW8AWTf5N/CKBoost-Redesign?node-id=5678-32045)
  - [Engineering spec · 01 Fund quests and launch](https://www.figma.com/design/nxsPSskHMjrxLYW8AWTf5N/CKBoost-Redesign?node-id=5679-32045)
  - [Engineering spec · 02 Invite reviewers and compare access](https://www.figma.com/design/nxsPSskHMjrxLYW8AWTf5N/CKBoost-Redesign?node-id=5679-32056)
  - [Engineering spec · 03 Extend the campaign deadline](https://www.figma.com/design/nxsPSskHMjrxLYW8AWTf5N/CKBoost-Redesign?node-id=5679-32068)
  - [Engineering spec · 04 Approve submissions and top up rewards](https://www.figma.com/design/nxsPSskHMjrxLYW8AWTf5N/CKBoost-Redesign?node-id=5679-32080)
  - [Engineering spec · 05 Reclaim unused quest rewards](https://www.figma.com/design/nxsPSskHMjrxLYW8AWTf5N/CKBoost-Redesign?node-id=5679-32092)
  - [Engineering spec · 06 Choose winners and conclude](https://www.figma.com/design/nxsPSskHMjrxLYW8AWTf5N/CKBoost-Redesign?node-id=5679-32104)
  - [Engineering spec · 07 Claim contributor rewards](https://www.figma.com/design/nxsPSskHMjrxLYW8AWTf5N/CKBoost-Redesign?node-id=5679-32117)
  - [Engineering spec · First Quest Win badge](https://www.figma.com/design/nxsPSskHMjrxLYW8AWTf5N/CKBoost-Redesign?node-id=5679-32129)
- [Leaderboard + Tipping](https://www.figma.com/design/nxsPSskHMjrxLYW8AWTf5N/CKBoost-Redesign?node-id=5711-93578)
  - [Leaderboard · Engineering handoff](https://www.figma.com/design/nxsPSskHMjrxLYW8AWTf5N/CKBoost-Redesign?node-id=9270-112117)
  - [Tipping · Engineering handoff](https://www.figma.com/design/nxsPSskHMjrxLYW8AWTf5N/CKBoost-Redesign?node-id=9278-12983)
  - [Admin console - Tipping (Updates)](https://www.figma.com/design/nxsPSskHMjrxLYW8AWTf5N/CKBoost-Redesign?node-id=9828-22653)
  - [User profile (Updates)](https://www.figma.com/design/nxsPSskHMjrxLYW8AWTf5N/CKBoost-Redesign?node-id=9828-22662)
- [Onboarding](https://www.figma.com/design/nxsPSskHMjrxLYW8AWTf5N/CKBoost-Redesign?node-id=15023-96857)
