(async function diagnosePlayButton() {
  "use strict";

  console.log("══════════════════════════════════");
  console.log("🔍 MIDI 详情页播放按钮诊断");
  console.log("══════════════════════════════════");

  // 1. 检查 JZZ.MIDI.SMF 是否存在
  console.log("\n📌 1. 检查 JZZ.MIDI.SMF");
  if (window.JZZ && window.JZZ.MIDI && window.JZZ.MIDI.SMF) {
    console.log("   ✅ JZZ.MIDI.SMF 存在，类型:", typeof window.JZZ.MIDI.SMF);
    console.log(
      "   SMF 函数源码:",
      window.JZZ.MIDI.SMF.toString().substring(0, 200),
    );
  } else {
    console.log("   ❌ JZZ.MIDI.SMF 不存在！");
    console.log("   JZZ 是否存在:", !!window.JZZ);
    if (window.JZZ) {
      console.log("   JZZ.MIDI 是否存在:", !!window.JZZ.MIDI);
      if (window.JZZ.MIDI) {
        console.log("   JZZ.MIDI 的 keys:", Object.keys(window.JZZ.MIDI));
      }
    }
  }

  // 2. 搜索所有可能的播放按钮
  console.log("\n📌 2. 搜索可能的播放按钮");
  const candidates = [];

  // 2a. 带 play 关键字的元素
  const playSelectors = [
    '[id*="play"]',
    '[id*="Play"]',
    '[class*="play"]',
    '[class*="Play"]',
    '[class*="player"]',
    '[class*="Player"]',
    'button[aria-label*="play" i]',
    'button[aria-label*="Play"]',
    'button[title*="play" i]',
    'button[title*="Play"]',
    'svg[class*="play"]',
    'i[class*="play"]',
    ".fa-play",
    '[data-action*="play"]',
    '[data-action*="Play"]',
    '[onclick*="play"]',
    '[onclick*="Play"]',
  ];

  for (const sel of playSelectors) {
    try {
      const els = document.querySelectorAll(sel);
      if (els.length > 0) {
        els.forEach((el) => {
          candidates.push({
            selector: sel,
            tag: el.tagName,
            id: el.id || "(无)",
            className:
              (typeof el.className === "string"
                ? el.className
                : el.className?.baseVal || "") || "(无)",
            text: (el.textContent || "").trim().substring(0, 80),
            rect: el.getBoundingClientRect(),
            displayed: el.offsetParent !== null, // 是否可见
            el: el,
          });
        });
      }
    } catch (e) {
      /* 忽略无效选择器 */
    }
  }

  // 2b. 所有 button 元素
  console.log("\n   所有 <button> 元素:");
  document.querySelectorAll("button").forEach((btn, i) => {
    const rect = btn.getBoundingClientRect();
    console.log(
      `   [btn-${i}] id="${btn.id || "(无)"}" class="${btn.className}" text="${(btn.textContent || "").trim().substring(0, 60)}" visible=${btn.offsetParent !== null} pos=(${Math.round(rect.x)},${Math.round(rect.y)}) size=(${Math.round(rect.width)}x${Math.round(rect.height)})`,
    );
  });

  // 3. 查看播放器区域
  console.log("\n📌 3. 查看播放器/音频相关元素");
  const audioSelectors = [
    "audio",
    "video",
    '[class*="player"]',
    '[class*="Player"]',
    '[id*="player"]',
    '[id*="Player"]',
    "#player",
    ".player",
    "audio-player",
    "midi-player",
  ];
  for (const sel of audioSelectors) {
    const els = document.querySelectorAll(sel);
    if (els.length > 0) {
      console.log(`   "${sel}" → ${els.length} 个`);
      els.forEach((el, i) => {
        console.log(
          `     [${i}] tag=<${el.tagName}> id="${el.id || "(无)"}" class="${(typeof el.className === "string" ? el.className : "") || "(无)"}" visible=${el.offsetParent !== null}`,
        );
      });
    }
  }

  // 4. 去重后的候选按钮
  console.log('\n📌 4. 去重后的"播放相关"候选元素汇总:');
  const seen = new Set();
  const unique = [];
  for (const c of candidates) {
    if (!seen.has(c.el)) {
      seen.add(c.el);
      unique.push(c);
    }
  }

  if (unique.length === 0) {
    console.log('   ⚠️ 未找到任何包含 "play" 关键词的元素！');
    console.log("   → 需要手动检查页面 DOM，找到播放按钮。");
    console.log("   → 提示：可能是动态生成的组件，选择器不包含 play 关键词。");
  } else {
    unique.forEach((c, i) => {
      const vis = c.displayed ? "✅可见" : "❌隐藏";
      console.log(
        `   [${i}] ${vis} <${c.tag}> id="${c.id}" class="${c.className.substring(0, 60)}" text="${c.text}" selector="${c.selector}"`,
      );
    });
  }

  // 5. 尝试 Hook SMF 并自动点击候选按钮
  console.log("\n📌 5. 尝试 Hook SMF 并自动触发（实验性）");

  if (!window.JZZ || !window.JZZ.MIDI || !window.JZZ.MIDI.SMF) {
    console.log("   ⚠️ 跳过：JZZ.MIDI.SMF 不存在，无法测试。");
    console.log("\n══════════════════════════════════");
    console.log("📋 诊断完成。请将以上全部输出贴给我。");
    return;
  }

  // Hook SMF 监听
  let smfCalled = false;
  const oldSMF = window.JZZ.MIDI.SMF;
  window.JZZ.MIDI.SMF = function (...args) {
    smfCalled = true;
    console.log(
      "   🎉🎉🎉 SMF 被调用了！第一个参数长度:",
      args[0]?.length,
      "字符",
    );
    window.JZZ.MIDI.SMF = oldSMF; // 恢复
    return oldSMF(...args);
  };
  console.log("   ✅ 已临时 Hook SMF");

  // 尝试点击可见的候选按钮
  const visibleCandidates = unique.filter((c) => c.displayed);
  if (visibleCandidates.length > 0) {
    console.log(
      `   尝试点击 ${visibleCandidates.length} 个可见候选按钮（每次间隔 2 秒）...`,
    );
    for (let i = 0; i < visibleCandidates.length; i++) {
      const c = visibleCandidates[i];
      console.log(
        `   → 点击 [${i}]: <${c.tag}> "${c.text.substring(0, 50)}" ...`,
      );
      try {
        c.el.click();
      } catch (e) {
        console.log(`     ❌ 点击失败: ${e.message}`);
        // 尝试 dispatchEvent
        try {
          c.el.dispatchEvent(
            new MouseEvent("click", { bubbles: true, cancelable: true }),
          );
          console.log("     → 使用 dispatchEvent 重试");
        } catch (e2) {
          console.log(`     ❌ dispatchEvent 也失败: ${e2.message}`);
        }
      }
      await new Promise((r) => setTimeout(r, 2000));

      if (smfCalled) {
        console.log(`   ✅✅✅ 成功！点击 [${i}] 触发了 SMF 调用！`);
        console.log(`   播放按钮选择器: "${c.selector}"`);
        console.log(`   标签: <${c.tag}> id="${c.id}" class="${c.className}"`);
        break;
      } else {
        console.log(`   → 未触发 SMF，继续下一个...`);
      }
    }

    if (!smfCalled) {
      console.log("   ❌ 所有候选按钮都没有触发 SMF。");
      console.log("   → 可能的原因:");
      console.log("     1. 播放按钮不在候选列表中（选择器不包含 play 关键词）");
      console.log("     2. 需要额外的前置操作（如先加载音频资源）");
      console.log("     3. 页面使用了事件委托，click 模拟无效");
      console.log("     4. 按钮是动态创建的，当前时机尚未渲染");
    }
  } else {
    console.log("   ⚠️ 没有可见的候选按钮可点击。");
  }

  // 恢复 Hook
  window.JZZ.MIDI.SMF = oldSMF;

  console.log("\n══════════════════════════════════");
  console.log("📋 诊断完成。请将以上全部输出贴给我。");
})();