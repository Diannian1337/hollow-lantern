// The engine still writes its narration (system lines, turn hints) in English. These patterns show
// those lines in Chinese. Each entry is [regex, (...groups) => text]; the first match wins, and a
// line no pattern matches is shown as it is. Character names are swapped afterwards by i18n.sys(),
// so the patterns keep them as they come. Once the engine writes in the chosen language itself,
// nothing here matches and this table can go.
const ROLE = {
  Wolf: '狼人', Wolves: '狼人', Traitor: '叛徒', Traitors: '叛徒', Engineer: '工程师', Engineers: '工程师',
  Doctor: '医生', Doctors: '医生', 'Guardian Angel': '守护天使', 'Guardian Angels': '守护天使',
  'Stay-behind': '留守人员', 'Stay-behinds': '留守人员', Crew: '船员',
};
const SESSION = { 'late morning': '上午', afternoon: '下午' };

// "A, B and C" → "A、B 和 C"; "A or B" → "A 或 B"
const names = (s) => s.replace(/, (?:and |or )?/g, '、').replace(/ and /g, ' 和 ').replace(/ or /g, ' 或 ');
const role = (r) => ROLE[r] || r;
const res = (r) => (/Wolf/.test(r) ? '狼人！' : '人类');
const EVIDENCE = { strong: '证据充分', medium: '证据一般', weak: '证据薄弱', none: '没有证据', no: '没有证据' };
const ev = (e) => EVIDENCE[e] || e;
// The checkpoints of the time rewind (game-ui/server/timeline.js POINT_TEXT)
const POINT = {
  'the start of the discussion': '讨论开始时', 'the start of the challenges': '质询开始时', 'the start of the vote': '投票开始时',
  'the first private talks': '第一轮私聊前', 'the second private talks': '第二轮私聊前', 'the start of the evening': '傍晚行动前',
};
// "Rue: Wolf, Bram: Crew" → "Rue：狼人、Bram：船员"
const reveal = (s) => s.split(', ').map((x) => x.replace(/^(.+): (.+)$/, (_, n, r) => `${n}：${role(r)}`)).join('、');
// "is a Wolf" / "was a Human"
const isWhat = (w) => ({ 'is a Wolf': '是狼人', 'is a Human': '是人类', 'was a Wolf': '是狼人', 'was a Human': '是人类' }[w] || w);
// "2 Wolves, 1 Traitor and 3 Crew" → "2 名狼人、1 名叛徒和 3 名船员"
const setup = (s) => s.split(/, | and /).map((x) => x.replace(/^(\d+) (.+)$/, (_, n, r) => `${n} 名${role(r)}`)).join('、');

export const ZH_ENGINE = [
  // ── time rewind (game-ui/server/timeline.js) ──
  [/^Time runs backward\. You are back at Day (\d+), (.+)\. Only you remember what happened\. \((\d+) time shards? spent, (\d+) left\)$/,
    (d, p, c, l) => `时光倒流。你回到了第 ${d} 天${POINT[p] || p}。只有你记得发生过什么。（花费 ${c} 枚时间碎片，剩余 ${l} 枚）`],
  [/^You are dead, and you have no time shards left to turn back the clock\. Your story ends here\.$/, () => '你死了，也没有时间碎片可以让时间倒流了。你的故事到此为止。'],
  [/^You let your death stand\. Your story ends here\.$/, () => '你选择接受自己的死亡。你的故事到此为止。'],
  [/^You have died\. Spend time shards to go back to an earlier moment, or let it end here\.$/, () => '你死了。可以花时间碎片回到更早的时间点，也可以就此结束。'],
  [/^Choose a moment to go back to$/, () => '请选择要回到的时间点'],

  // ── morning ──
  [/^Day 1, morning\. The masquerade aboard the Hollow Lantern has just begun, and everyone gathers in the ballroom as the lights flicker\.\.\. \(seed (\d+)\)$/,
    (seed) => `第 1 天，早晨。空灯号上的假面舞会刚刚开始，灯光闪烁，众人在舞厅集合……（种子 ${seed}）`],
  [/^Day (\d+), morning\. Everyone gathers in the ballroom\.$/, (d) => `第 ${d} 天，早晨。众人在舞厅集合。`],
  [/^(?:Roles aboard|Aboard) tonight: (.+)\. Everyone knows these numbers, but not who has which role\.$/,
    (s) => `今晚船上：${setup(s)}。人数大家都知道，但没人知道谁是什么身份。`],
  [/^You are the (.+?)\. Your role this game: (.+?)\.(?: Your fellow Wolf: (.+)\.)?$/,
    (n, r, p) => `你是${n}。本局身份：${role(r)}。${p ? `你的狼人同伴：${names(p)}。` : ''}`],
  [/^Everyone is here\. Nobody has died yet, but someone will still be voted out today\.$/, () => '大家都到齐了。还没有人死去，但今天仍会有人被投票送走。'],
  [/^Everyone is here\. The night passed quietly: nobody died\.$/, () => '大家都到齐了。昨夜很平静，没有人死去。'],
  [/^(.+) never arrives\. Their mask is found lying in the corridor\.\.\. .+ is dead\.$/, (n) => `${n} 没有出现。走廊里只找到了 ${n} 的面具……${n} 死了。`],

  // ── challenges and confrontations ──
  [/^That makes (\d+) challenges today, the most allowed\. The vote begins\.$/, (n) => `今天已经有 ${n} 次质询，达到上限。投票开始。`],
  [/^Everyone who could challenge has already done so today\. The vote begins\.$/, () => '今天能发起质询的人都已经发起过了。投票开始。'],
  [/^Nobody raises a challenge\. The vote begins\.$/, () => '没有人发起质询。投票开始。'],
  [/^There are no challenges on Day 1\. The vote begins\.$/, () => '第 1 天没有质询。投票开始。'],
  [/^Nobody else wants to challenge\. The vote begins\.$/, () => '没有人还想发起质询。投票开始。'],
  [/^(.+) challenges (.+)!$/, (a, b) => `${a} 向 ${b} 发起质询！`],
  [/^(.+) and (.+) agree to end the confrontation\. \((.+) vs (.+)\)$/, (a, b, c, d) => `${a} 和 ${b} 同意结束对质。（${c} 对 ${d}）`],
  [/^(.+) ends the confrontation\. \((.+) vs (.+)\)$/, (a, c, d) => `${a} 结束了对质。（${c} 对 ${d}）`],
  [/^The argument is going in circles, so the confrontation is stopped\. \((.+) vs (.+)\)$/, (c, d) => `争论陷入循环，对质被叫停。（${c} 对 ${d}）`],
  [/^The confrontation has run its (\d+) rounds and is stopped\. \((.+) vs (.+)\)$/, (n, c, d) => `对质已进行满 ${n} 回合，被叫停。（${c} 对 ${d}）`],

  // ── the vote ──
  [/^(.+) is sent to the Cold with (\d+) votes?\.$/, (n, v) => `${n} 以 ${v} 票被送进了冷冻舱。`],
  [/^The vote is tied between (.+)\. Everyone votes again, choosing only between them\.$/, (n) => `${names(n)} 票数相同。所有人重新投票，只能在他们之中选择。`],
  [/^The runoff is tied again between (.+)\. The Cold chooses by lot: (.+) is sent away\.$/, (n, o) => `加投再次平票：${names(n)}。冷冻舱以抽签决定：${o} 被送走了。`],

  // ── free time ──
  [/^Free time\. The meeting breaks up, and everyone drifts off around the ship\.$/, () => '自由时间。会议散了，大家各自在船上走动。'],
  [/^Late morning\. Anyone may go and find one person for a private talk, or keep to themselves\.$/, () => '上午。每个人都可以去找一个人私聊，或者独自待着。'],
  [/^Afternoon\. Once more, anyone may go and find one person for a private talk, or keep to themselves\.$/, () => '下午。每个人都可以再去找一个人私聊，或者独自待着。'],
  [/^You decide to go and find (.+)\.$/, (n) => `你决定去找 ${n}。`],
  [/^You decide to keep to yourself for now\.$/, () => '你决定先独自待着。'],
  [/^You find (.+) and pull them aside for a private talk\.$/, (n) => `你找到 ${n}，把对方拉到一旁私聊。`],
  [/^(.+) comes to find you for a private talk\.$/, (n) => `${n} 来找你私聊。`],
  [/^(.+) finds (.+) for a private talk\.$/, (a, b) => `${a} 找 ${b} 私聊。`],
  [/^You and (.+) part ways\.$/, (n) => `你和 ${n} 分开了。`],
  [/^(.+) and (.+) part ways\.$/, (a, b) => `${a} 和 ${b} 分开了。`],
  [/^The (late morning|afternoon) passes quietly\.$/, (s) => `${SESSION[s]}平静地过去了。`],
  [/^goes to find (.+)$/, (n) => ` 去找 ${n}`],
  [/^keeps to themselves$/, () => ' 独自待着'],
  [/^stays silent$/, () => ' 保持沉默'],
  [/^wants to challenge (.+) \((\w+) evidence\)$/, (n, e) => ` 想要质询 ${n}（${ev(e)}）`],
  [/^still wants to challenge (.+) \((\w+) evidence\)$/, (n, e) => ` 仍想质询 ${n}（${ev(e)}）`],
  [/^now wants to challenge (.+) instead of (.+) \((\w+) evidence\)$/, (a, b, e) => ` 改为想质询 ${a}，而不是 ${b}（${ev(e)}）`],
  [/^no longer wants to challenge (.+)$/, (n) => ` 不再想质询 ${n}`],
  [/^wanted to challenge (.+), but no challenges are left today$/, (n) => ` 想质询 ${n}，但今天的质询次数已经用完`],
  [/^does not challenge$/, () => ' 不发起质询'],
  [/^Challenge order this round: (.+)$/, (s) => `本轮质询顺序：${s.split(', ').map((x) => x.replace(/^(.+) → (.+) \((\w+)\)$/, (_, a, b, e) => `${a} → ${b}（${ev(e)}）`)).join('、')}`],

  // ── evening and night ──
  [/^Evening\. The lights dim, and everyone heads back toward their cabins\.$/, () => '傍晚。灯光暗下，大家各自回到舱房。'],
  [/^Night\. Everyone is asleep, and the corridors go dark\.$/, () => '夜晚。所有人都睡了，走廊陷入黑暗。'],
  [/^\[Wolf\] (.+) decides: the Wolves attack (.+)$/, (a, b) => `[狼人] ${a} 做出决定：狼人今晚袭击 ${b}`],
  [/^\[Guardian Angel\] (.+) protects (.+) tonight$/, (a, b) => `[守护天使] ${a} 今晚守护 ${b}`],
  [/^\[Engineer\] (.+) investigated (.+): (a Wolf!|a Human)$/, (a, b, r) => `[工程师] ${a} 调查了 ${b}：${res(r)}`],
  [/^\[Doctor\] (.+) examines (.+), who was sent to the Cold yesterday: (a Wolf!|a Human)$/, (a, b, r) => `[医生] ${a} 检查了昨天被送进冷冻舱的 ${b}：${res(r)}`],

  // ── turn hints ──
  [/^Day (\d+), opening round\. Say something, or stay silent\.$/, (d) => `第 ${d} 天，开场发言。说点什么，或者保持沉默。`],
  [/^The floor is open \(challenge (\d+) of at most (\d+) today\)\. Challenge someone, or let the meeting go on\.$/,
    (a, b) => `现在可以发起质询（今天第 ${a} 次，最多 ${b} 次）。质询某人，或者让会议继续。`],
  [/^You challenged (.+?)\. Round (\d+) of (\d+)\.(?: (.+) has asked to end the confrontation: end it too, or answer and keep going\.)?$/,
    (n, a, b, e) => `你质询了 ${n}。第 ${a} / ${b} 回合。${e ? `${e} 提出结束对质：你可以同意结束，也可以回应并继续。` : ''}`],
  [/^You are challenged by (.+?)\. Round (\d+) of (\d+)\.(?: (.+) has asked to end the confrontation: end it too, or answer and keep going\.)?$/,
    (n, a, b, e) => `${n} 质询了你。第 ${a} / ${b} 回合。${e ? `${e} 提出结束对质：你可以同意结束，也可以回应并继续。` : ''}`],
  [/^(.+) asks you to testify\. You may refuse\.$/, (n) => `${n} 请你作证。你可以拒绝。`],
  [/^Runoff vote: the first vote was tied\. Choose between (.+)\.$/, (n) => `加投：第一轮平票。请在 ${names(n)} 之间选择。`],
  [/^Vote for the character you think is a Wolf\. Someone will be sent to the Cold today\.$/, () => '投给你认为是狼人的角色。今天会有一个人被送进冷冻舱。'],
  [/^You lead the Wolves tonight\. Choose who to attack; your partner has had their say\.$/, () => '今晚由你带领狼人。选择袭击对象；你的同伴已经表过态了。'],
  [/^You are the Guardian Angel\. Choose who to protect tonight \(not yourself\)\.$/, () => '你是守护天使。选择今晚要守护的人（不能是自己）。'],
  [/^Secret Wolf talk\. You lead tonight: propose a target; you decide after your partner answers\.$/, () => '狼人密谈。今晚由你带领：先提出目标，等同伴回应后由你决定。'],
  [/^Secret Wolf talk\. (.+) leads tonight\. Propose a target and say why\.$/, (n) => `狼人密谈。今晚由 ${n} 带领。提出一个目标并说明理由。`],
  [/^You are the Engineer\. Before going to sleep, choose who to investigate\.$/, () => '你是工程师。睡前选择要调查的人。'],
  [/^Free time, (late morning|afternoon): choose someone to go and find for a private talk, or keep to yourself\.$/,
    (s) => `自由时间（${SESSION[s]}）：选一个人去私聊，或者独自待着。`],
  [/^Private talk with (.+) \((late morning|afternoon)\), your message (\d+) of (\d+)\. Only the two of you know this talk is happening\.$/,
    (n, s, a, b) => `与 ${n} 私聊（${SESSION[s]}），你的第 ${a} / ${b} 句。只有你们两个知道这次谈话。`],

  // ── end of the game ──
  [/^The Humans win! Every Wolf has been sent to the Cold\.\s+Roles: (.+)$/, (r) => `人类获胜！所有狼人都被送进了冷冻舱。身份：${reveal(r)}`],
  [/^The Wolves win \(and the Traitor with them\)\.\.\. the Lantern goes dark\.\s+Roles: (.+)$/, (r) => `狼人获胜（叛徒随之获胜）……灯火熄灭了。身份：${reveal(r)}`],

  // ── the AI service (shown on the halt panel) ──
  // (Anthropic, DeepSeek or OpenAI: llm.js hintFor() puts in the provider's name and key)
  [/^Could not reach the (Anthropic|DeepSeek|OpenAI) API\. Check your network or proxy, then click Retry\.$/, (p) => `无法连接 ${p} API。请检查网络或代理，然后点击“重试”。`],
  [/^The API key was rejected\. Fix (ANTHROPIC|DEEPSEEK|OPENAI)_API_KEY in lab\/\.env and restart the server\.$/, (k) => `API key 被拒绝或没有设置。请修改 lab/.env 里的 ${k}_API_KEY，然后重启服务器。`],
  [/^Rate limited by the (Anthropic|DeepSeek|OpenAI) API\. Wait a little, then click Retry\.$/, (p) => `${p} API 请求过于频繁。稍等片刻，然后点击“重试”。`],
  [/^The (Anthropic|DeepSeek|OpenAI) API returned a server error or is overloaded\. Wait a little, then click Retry\.$/, (p) => `${p} API 返回了服务器错误或负载过高。稍等片刻，然后点击“重试”。`],
  [/^The API rejected the request as invalid\. This is a bug in the lab; check the server console\.$/, () => 'API 认为请求无效。这是引擎的问题，请查看服务器控制台。'],
  [/^The (Anthropic|DeepSeek|OpenAI) API returned an error\. See the details, then click Retry\.$/, (p) => `${p} API 返回了错误。请查看详情，然后点击“重试”。`],
  [/^The Anthropic API could not be reached\.$/, () => '无法连接 Anthropic API。'],

  // ── errors from the server (toasts) ──
  [/^It is not your turn$/, () => '现在还没轮到你。'],
  [/^Your speech cannot be empty$/, () => '发言不能为空。'],
  [/^Your line cannot be empty$/, () => '台词不能为空。'],
  [/^Your testimony cannot be empty$/, () => '证词不能为空。'],
  [/^Your message cannot be empty$/, () => '消息不能为空。'],
  [/^Say something to your partner$/, () => '先对同伴说点什么。'],
  [/^Choose a valid target to propose$/, () => '请选择一个有效的目标。'],
  [/^Invalid target$/, () => '目标无效。'],
  [/^Choose someone to challenge$/, () => '请选择要质询的人。'],
  [/^That character cannot be called as a witness now$/, () => '现在不能请这个角色作证。'],
  [/^The previous step is still running$/, () => '上一步还在进行中。'],
  [/^Game not found\. The server was probably restarted; start a new game\.$/, () => '找不到这局游戏。服务器可能重启过，请开始新游戏。'],
  [/^Request body is not valid JSON$/, () => '请求内容不是有效的 JSON。'],
  [/^Unknown endpoint$/, () => '未知的接口。'],
  [/^The game server cannot be reached\. Is it still running\?$/, () => '连接不上游戏服务器。它还在运行吗？'],

  // ── a role claim the engine refuses (one problem per line) ──
  [/^You already claimed to be the (.+)\. You cannot now claim to be the (.+) as well\.$/, (a, b) => `你已经声称自己是${role(a)}，不能再声称自己是${role(b)}。`],
  [/^You already named (.+) as the other Stay-behind\. You cannot change your partner\.$/, (n) => `你已经说过 ${n} 是另一名留守人员，不能更换搭档。`],
  [/^Your fellow Stay-behind is (.+), not (.+)\. A real Stay-behind always names the real partner\.$/, (a, b) => `你的留守搭档是 ${a}，不是 ${b}。真正的留守人员总会说出真正的搭档。`],
  [/^When claim_role is "(.+)", claim_result must be "wolf" or "human"\.$/, () => '声称这个身份时，结果必须是“狼人”或“人类”。'],
  [/^(.+) is your packmate: calling them "a Wolf" hurts your own pack\. Report a result that helps the Wolves\.$/, (n) => `${n} 是你的狼人同伴：说对方是狼人只会伤害自己的狼群。请报一个对狼人有利的结果。`],
  [/^You already reported that (.+) (is a Wolf|is a Human|was a Wolf|was a Human)\. You cannot change your story\.$/, (n, w) => `你已经报告过 ${n} ${isWhat(w)}，不能改口。`],
  [/^You have not investigated (.+), so you cannot report a result for .+\.$/, (n) => `你没有调查过 ${n}，所以不能报告 ${n} 的结果。`],
  [/^Your real result is that (.+) (is a Wolf|is a Human)\. The Engineer must report truthfully\.$/, (n, w) => `你的真实结果是 ${n} ${isWhat(w)}。工程师必须如实报告。`],
  [/^(.+) was not sent to the Cold on an earlier day, so a Doctor cannot have examined them\. The Doctor only examines characters voted out on earlier days\.$/,
    (n) => `${n} 之前没有被送进冷冻舱，所以医生不可能检查过对方。医生只检查之前被投票送走的角色。`],
  [/^You have not examined (.+) yet\.$/, (n) => `你还没有检查过 ${n}。`],
  [/^Your real result is that (.+) (was a Wolf|was a Human)\. The Doctor must report truthfully\.$/, (n, w) => `你的真实结果是 ${n} ${isWhat(w)}。医生必须如实报告。`],
  [/^You have never protected (.+)\. The Guardian Angel must report truthfully\.$/, (n) => `你从来没有守护过 ${n}。守护天使必须如实报告。`],
  // ── what only the player knows (case file, My secrets); names come without "(id)" (i18n.forPlayer) ──
  [/^Your role: (.+)$/, (r) => `你的身份：${role(r)}`],
  [/^You have no extra information\.$/, () => '你没有额外的信息。'],
  // Wolf
  [/^You are the only Wolf in this game\. You have no packmate: you hunt alone\.$/, () => '这局只有你一只狼人。你没有同伴，只能独自狩猎。'],
  [/^(.+) is a fellow Wolf, one of your pack\. You know each other; nobody else knows any of you\.$/, (n) => `${n} 是你的狼人同伴。你们互相知道身份，其他人都不知道。`],
  [/^Your fellow Wolf (.+) has been eliminated\.$/, (n) => `你的狼人同伴 ${n} 已经出局。`],
  [/^You are the last Wolf\.$/, () => '你是最后一只狼人。'],
  [/^- Night of Day (\d+): (.+?) chose to attack (.+?)(?:; (.+) died|, but (.+) survived: someone must have protected them)?$/,
    (d, by, tgt, died, saved) => `- 第 ${d} 天夜里：${by === 'you' ? '你' : by} 选择袭击 ${tgt}${died ? `，${died} 死了` : saved ? `，但 ${saved} 活了下来：一定有人守护了对方` : ''}`],
  [/^There is exactly one Traitor among the other (\d+) characters \(it may already be dead\)\. You are not told who it is\.$/,
    (n) => `其余 ${n} 名角色中正好有一名叛徒（可能已经出局）。你不知道是谁。`],
  [/^Claims you know are false \(so the speaker is not what they claim; most likely the Traitor, or a Crew member bluffing\)\. Never reveal that you know this:$/,
    () => '你知道是假的声明（说话的人不是他声称的身份，多半是叛徒，也可能是虚张声势的船员）。千万别暴露你知道这一点：'],
  [/^- Day (\d+): (.+?) (privately told you they are|claimed to be) a Stay-behind, together with (.+), but (.+) is a Wolf, so this is a lie\. Crew never fake this claim, so (.+) is almost certainly the Traitor\.$/,
    (d, n, how, mate, w, t) => `- 第 ${d} 天：${n} ${how === 'claimed to be' ? '声称' : '私下告诉你'}自己和 ${mate} 是留守人员，但 ${w} 是狼人，所以这是谎话。船员从不假冒这个身份，所以 ${t} 几乎可以肯定是叛徒。`],
  [/^- Day (\d+): (.+?) (privately told you they are|claimed to be) the (Engineer|Doctor) and reported that (.+?)(?:, who was sent to the Cold,)? (is a Wolf|is a Human|was a Wolf|was a Human), but (.+) (is not a Wolf|is a Wolf)\.$/,
    (d, n, how, r, tgt, w, t, truth) => `- 第 ${d} 天：${n} ${how === 'claimed to be' ? '声称' : '私下告诉你'}自己是${role(r)}，并报告 ${tgt}${r === 'Doctor' ? '（已被送进冷冻舱）' : ''}${isWhat(w)}，但 ${t} ${truth === 'is a Wolf' ? '是狼人' : '不是狼人'}。`],
  // Traitor
  [/^You are the Traitor: a Human who secretly serves the Wolves\. You do not know who the Wolves are, and they do not know you\. The Engineer and the Doctor would see you as a Human\.$/,
    () => '你是叛徒：暗中为狼人效力的人类。你不知道谁是狼人，狼人也不知道你是谁。在工程师和医生看来，你是人类。'],
  // Engineer
  [/^You have not investigated anyone yet\.$/, () => '你还没有调查过任何人。'],
  [/^- Evening of Day (\d+): you investigated (.+), who (is a Wolf|is a Human)$/, (d, n, w) => `- 第 ${d} 天傍晚：你调查了 ${n}，对方${isWhat(w)}`],
  // Doctor
  [/^You have not examined anyone yet\. Each morning you examine whoever was sent to the Cold the day before\.$/, () => '你还没有检查过任何人。每天早晨，你会检查前一天被送进冷冻舱的人。'],
  [/^- Morning after Day (\d+): you examined (.+), who was sent to the Cold on Day (\d+) and (was a Wolf|was a Human)$/,
    (d, n, d2, w) => `- 第 ${d} 天后的早晨：你检查了第 ${d2} 天被送进冷冻舱的 ${n}，对方${isWhat(w)}`],
  // Guardian Angel
  [/^You have not protected anyone yet\.$/, () => '你还没有守护过任何人。'],
  [/^- Evening of Day (\d+): you protected (.+?)\. Nobody died that night, so the Wolves must have attacked .+ and you saved them \(this proves .+ is not a Wolf, though they could still be the Traitor\)$/,
    (d, n) => `- 第 ${d} 天傍晚：你守护了 ${n}。那一夜没有人死去，所以狼人一定袭击了 ${n}，而你救下了对方（这证明 ${n} 不是狼人，但仍可能是叛徒）`],
  [/^- Evening of Day (\d+): you protected (.+?)\. Someone else was killed that night: the Wolves simply attacked another character\. Your protection still worked for the one you protected; this is not a failure and says nothing against you$/,
    (d, n) => `- 第 ${d} 天傍晚：你守护了 ${n}。那一夜有别人被杀：狼人只是袭击了另一个角色。你的守护对 ${n} 依然有效；这不是失误，也不会对你不利`],
  [/^- Evening of Day (\d+): you protected (.+)$/, (d, n) => `- 第 ${d} 天傍晚：你守护了 ${n}`],
  // Stay-behind
  [/^You are a Stay-behind, but your partner is not in this game\.$/, () => '你是留守人员，但你的搭档不在这局游戏里。'],
  [/^Your fellow Stay-behind is (.+?)\. You know for certain that .+ is a Human, and .+ knows the same about you\. Nobody else knows this unless one of you says so\.$/,
    (n) => `你的留守搭档是 ${n}。你确定 ${n} 是人类，${n} 也确定你是人类。除非你们之中有人说出来，否则没有别人知道。`],
  [/^Your fellow Stay-behind (.+?) is gone, but you still know for certain that .+ was a Human\. The two of you were the Stay-behind pair, and that does not change now that .+ is gone\.$/,
    (n) => `你的留守搭档 ${n} 已经出局，但你仍然确定 ${n} 是人类。你们俩是那一对留守人员，这一点不会因为 ${n} 出局而改变。`],
  [/^Stay-behind claims you know are false:$/, () => '你知道是假的留守人员声明：'],
  [/^- Day (\d+): (.+?) (privately told you they are|claimed to be) a Stay-behind(?:, together with (.+?)| \(without naming the other one\))\. That is a lie: the Stay-behinds are you and (.+)\. Only the Wolves and the Traitor fake this claim\.$/,
    (d, n, how, mate, p) => `- 第 ${d} 天：${n} ${how === 'claimed to be' ? '声称' : '私下告诉你'}自己${mate ? `和 ${mate} ` : ''}是留守人员${mate ? '' : '（没说搭档是谁）'}。这是谎话：留守人员是你和 ${p}。只有狼人和叛徒会假冒这个身份。`],
  // The pack's plans (the player is a Wolf)
  [/^Your pack's plan: (.+) (claims|means to claim) to be a Stay-behind together with (.+)\. Back the story up\.$/,
    (n, how, mate) => `狼群的计划：${n} ${how === 'claims' ? '声称' : '打算声称'}自己和 ${mate} 是留守人员。帮他们圆这个说法。`],
  [/^Your pack's plan: you and (.+) both claim to be the two Stay-behinds\. Keep vouching for each other and never vote for each other\.$/,
    (n) => `狼群的计划：你和 ${n} 都声称你们是那两名留守人员。继续互相担保，永远不要投对方。`],
  [/^Your pack's plan: (.+) has publicly claimed that the two of you are the Stay-behinds\. Confirm it the next time you speak: say that you and .+ are the Stay-behinds\.$/,
    (n) => `狼群的计划：${n} 已经公开声称你们俩是留守人员。下次发言时确认：说你和 ${n} 是留守人员。`],
  [/^Your pack's plan: you agreed before the game that (.+) will claim, in their opening-round speech on Day (\d+), that the two of you are the Stay-behinds, unless someone else claims to be a Stay-behind first\. Do not claim it before .+ does\. When .+ claims, confirm it at once, and from then on vouch for each other\.$/,
    (n, d) => `狼群的计划：你们开局前约定，${n} 会在第 ${d} 天的首轮发言里声称你们俩是留守人员，除非有人抢先声称自己是留守人员。在 ${n} 声称之前不要自己说。${n} 一声称，你就立刻确认，之后互相担保。`],
  [/^Your pack's plan: (.+) meant to claim that the two of you are the Stay-behinds, but another pair claimed first\. .+ may still contest it today, or drop the plan\. Follow .+'s lead: confirm only if .+ claims, and do not claim it on your own\.$/,
    (n) => `狼群的计划：${n} 本打算声称你们俩是留守人员，但另一对人抢先声称了。${n} 今天可能仍会争这个身份，也可能放弃计划。跟着 ${n} 走：只有 ${n} 声称了你才确认，不要自己先说。`],
  [/^Your pack's plan: (.+) is making a fake (Engineer|Doctor) claim\. Back it up when it helps, but not so hard that you look linked\.$/,
    (n, r) => `狼群的计划：${n} 正在假冒${role(r)}。有帮助时替对方说话，但别太用力，免得看起来你们是一伙的。`],
  [/^Your pack's plan: you agreed before the game that (.+) will fake-claim the (Engineer|Doctor) on Day (\d+)(, unless someone claims Engineer first|, even if someone else claims Doctor)\. Do not claim that role yourself\. Back the claim up, but not so hard that you look linked\.$/,
    (n, r, d, cond) => `狼群的计划：你们开局前约定，${n} 会在第 ${d} 天假冒${role(r)}${/unless/.test(cond) ? '，除非有人先声称自己是工程师' : '，即使已经有人声称自己是医生'}。你自己不要声称这个身份。帮对方圆说法，但别太用力，免得看起来你们是一伙的。`],
];
