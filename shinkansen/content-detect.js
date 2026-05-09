// content-detect.js — LHFY 段落偵測
// 負責語言偵測、容器排除、段落收集（collectParagraphs）、fragment 抽取。

(function(SK) {

  // ─── v0.76: 自動語言偵測 ─────────────────────────────────
  const SIMPLIFIED_ONLY_CHARS = new Set(
    '们这对没说还会为从来东车长开关让认应该头电发问时点学两国书' +
    '乐义习飞马鸟鱼与单亲边连达远运进过选钱铁错阅难页题风后' +
    '饭体办写农决况净减划动务区医华压变号叶员围图场坏块园圆' +
    '声处备够将层岁广张当径总战担择拥拨挡据换损摇数断无旧显' +
    '机权条极标样欢残毕气汇沟泽浅温湿灭灵热爱状独环现盖监盘' +
    '码确离种积称穷竞笔节范药虑虽见规览计订训许设评识证诉试' +
    '详语误读调贝负贡财贫购贸费赶递邮释银锁门间隐随雾静须领' +
    '颜饮驱验鸡麦龙龟齿齐复个亿仅优众伞伟传伦侨俭债偿储兰兴' +
    '养内册军冲冻凉凯击刘则刚创删剂剑剧劝劲劳势协卖卢卫厅' +
    '历厉厌县参双叠叹吓吗吨听启吴响哑唤啧喷团圣坚坛坝坟坠垒' +
    '垫墙壮壳壶夹夺奋奖妇妈娇娱孙宁宝实宠审宪宫宽宾寝寻导寿' +
    '尔尘尝尽属岛岭峡币师帐带帮庄庆库应庙废异弃弥弹强归当录' +
    '彻征忆忧怀态怂怜恋恶恼悦惊惧惨惩惯愤愿懒戏户扑执扩扫扬' +
    '扰抚抛抢护报拟拢拣拦拧挚挛挞挟挠挣挤挥捞捡捣掳掷掺揽' +
    '搀搁搂搅携摄摆摊撑撵攒敌敛斋斩旷昼晋晒晓晕暂术杀杂杆来' +
    '杨杰构枢枣枪枫柜柠栅栈栋栏树栖档桥桦桧桨桩梦检楼槛横樱' +
    '橱欧歼殡殴毁毙氢汉汤汹沪泪泻泼洁洒浆浇浊测济浓涂涛涝涟' +
    '涡涣润涨涩渊渔渗湾溃溅滚滞满滥滨滩潇潜澜濒灯灾灿炉炖炼' +
    '炽烁烂烛烟烦烧烫焕爷牵牺犊犹狈狭狮狱猎猪猫献玛玺珑琐电' +
    '画畅畴疗疟疠疮疯痈痉痒痨痪痫瘘瘪瘫癣癫皱盏盐盗睁睐睑瞒' +
    '瞩矫矿砖砚砺砾础硕碍碱礼祷祸禅秃秽税稳窍窑窜窝窥窦竖笃' +
    '笋笺笼筑筛筝筹签简箫篓篮篱籁类粮紧纠红纤约级纪纬纯纱纲' +
    '纳纵纷纸纹纽线练组细织终绍经绑结绕绘给绝绞统绣继绩绪续' +
    '绳维绵绷绸综绿缀缅缆缉缎缓缔缕编缘缚缝缠缤缩缴网罗罚罢' +
    '羁翘耸耻联聪肃肠肤肾肿胀胁胆胜胶脉脏脐脑脓脚脱脸腻腾舆' +
    '舰舱艰艳艺芜芦苇苍苹茎苏荣莱莲获莹莺萝营萧萨蒋蓝蓦蔷蔼' +
    '蕴虚虾蚁蚕蛮蛰蜕蜡蝇蝉螨衅衔补衬袄袭装裤观视觉触誉誊讲' +
    '讳讶讷论访诀诂诃诅诈诋诌诏译诒诓诔诖诘诙诛诜诟诠诡询诣' +
    '诤诧诨诩诫诬诮诰诱诲诳诵请诸诹诺诼诽课诿谀谁谂调谄谅谆' +
    '谈谊谋谌谍谎谏谐谑谒谓谔谕谗谙谚谜谟谠谢谣谤谦谨谩谬谭' +
    '谱谴谷责贤败账货质贩贪贬贮贵贷贺贾贿资赋赌赎赏赐赔赚赛' +
    '赞赠赢赵趋踪躏躯转轮软轰轴轻载较辅辆辈辉辑输辞辩辽迁迈' +
    '还违迟适逻遗遥邓邻郑酝酱鉴针钉钓钙钛钝钞钟钢钥钦钧钩钮' +
    '钻铃铅铜铝铠铡铭铺链销锅锋锐锡锣锤锦锭键锯锰镇镜闪闭闯' +
    '闲闷闹闻阀阁阔队阳阴阵阶际陆陈陕险难雏霁霉韦韩韵顶项顺' +
    '顽顾顿颁颂预颇颈颊频颗额颠颤飘饱饰馆馈馋驰驶驾骏骑骗骤' +
    '鲁鲜鸣鸭鹅鹤鹰黄'
  );

  const NON_CHINESE_LANG_PREFIX = /^(ja|ko)\b/i;
  const SIMPLIFIED_LANG_PREFIX = /^zh-(?:Hans|CN|SG|MY)\b/i;
  const TRADITIONAL_LANG_PREFIX = /^zh-(?:Hant|TW|HK|MO)\b/i;

  SK.isSimplifiedChinese = function isSimplifiedChinese(text) {
    const htmlLang = document.documentElement.lang || '';
    if (NON_CHINESE_LANG_PREFIX.test(htmlLang)) return false;

    const lettersOnly = text.replace(/[\s\d\p{P}\p{S}]/gu, '');
    if (lettersOnly.length === 0) return false;

    let cjkCount = 0;
    let simpCount = 0;
    let kanaCount = 0;

    for (const ch of lettersOnly) {
      const code = ch.codePointAt(0);
      if ((code >= 0x4E00 && code <= 0x9FFF) || (code >= 0x3400 && code <= 0x4DBF)) {
        cjkCount++;
        if (SIMPLIFIED_ONLY_CHARS.has(ch)) simpCount++;
      }
      if ((code >= 0x3040 && code <= 0x309F) || (code >= 0x30A0 && code <= 0x30FF)) {
        kanaCount++;
      }
    }

    if (kanaCount > 0 && kanaCount / lettersOnly.length > 0.05) return false;
    if (cjkCount / lettersOnly.length < 0.5) return false;
    if (TRADITIONAL_LANG_PREFIX.test(htmlLang)) return false;
    if (SIMPLIFIED_LANG_PREFIX.test(htmlLang)) return true;
    return cjkCount > 0 && simpCount / cjkCount >= 0.05;
  };

  function isCandidateText(el) {
    const text = el.innerText?.trim();
    if (!text || text.length < 2) return false;
    if (SK.isSimplifiedChinese(text)) return false;
    if (!/[\p{L}]/u.test(text)) return false;
    return true;
  }

  // ─── 容器排除 ─────────────────────────────────────────

  function isContentFooter(el) {
    if (!el || el.tagName !== 'FOOTER') return false;
    if (el.querySelector('.wp-block-query, .wp-block-post-title, .wp-block-post')) return true;
    let cur = el.parentElement;
    while (cur && cur !== document.body) {
      if (cur.tagName === 'ARTICLE' || cur.tagName === 'MAIN') return true;
      cur = cur.parentElement;
    }
    return false;
  }

  function isInsideExcludedContainer(el) {
    let cur = el;
    while (cur && cur !== document.body) {
      const tag = cur.tagName;
      if (tag === 'FOOTER' && isContentFooter(cur)) {
        cur = cur.parentElement;
        continue;
      }
      if (tag && SK.SEMANTIC_CONTAINER_EXCLUDE_TAGS.has(tag)) return true;
      const role = cur.getAttribute && cur.getAttribute('role');
      if (role && SK.EXCLUDE_ROLES.has(role)) return true;
      if (tag === 'HEADER' && role === 'banner') return true;
      if (cur.getAttribute && cur.getAttribute('contenteditable') === 'true') return true;
      if (role === 'textbox') return true;
      cur = cur.parentElement;
    }
    return false;
  }

  function isInteractiveWidgetContainer(el) {
    if (!el.querySelector('button, [role="button"]')) return false;
    const textLen = (el.innerText || '').trim().length;
    if (textLen >= 300) return false;
    return true;
  }

  function isNavigationUi(el) {
    return !!el.closest?.('nav, header, [role="navigation"], [aria-haspopup="menu"], [data-slot="dropdown-menu-trigger"]');
  }

  function isInsideSkippedInteractiveWidget(el) {
    let cur = el.parentElement;
    while (cur && cur !== document.body) {
      if (
        SK.BLOCK_TAGS_SET.has(cur.tagName) &&
        !SK.WIDGET_CHECK_EXEMPT_TAGS.has(cur.tagName) &&
        isInteractiveWidgetContainer(cur) &&
        !isNavigationUi(cur)
      ) {
        return true;
      }
      cur = cur.parentElement;
    }
    return false;
  }

  function hasSubstantiveElementChild(el) {
    return Array.from(el.children).some(child => SK.hasSubstantiveContent(child));
  }

  function findButtonLabelElement(button) {
    const candidates = Array.from(button.querySelectorAll('span, p, div'))
      .filter(el => !hasSubstantiveElementChild(el))
      .filter(el => SK.isVisible(el))
      .filter(el => isCandidateText(el));
    if (candidates.length === 0) return null;
    return candidates.sort((a, b) =>
      (a.innerText || '').trim().length - (b.innerText || '').trim().length
    )[0];
  }

  function findDirectButtonTextNode(button) {
    for (const child of button.childNodes) {
      if (child.nodeType !== Node.TEXT_NODE) continue;
      const text = (child.nodeValue || '').trim();
      if (text.length < 2) continue;
      if (SK.isSimplifiedChinese(text)) continue;
      if (!/[\p{L}]/u.test(text)) continue;
      return child;
    }
    return null;
  }

  function findDirectCandidateTextNode(el) {
    for (const child of el.childNodes) {
      if (child.nodeType !== Node.TEXT_NODE) continue;
      const text = (child.nodeValue || '').trim();
      if (text.length < 2) continue;
      if (SK.isSimplifiedChinese(text)) continue;
      if (!/[\p{L}]/u.test(text)) continue;
      return child;
    }
    return null;
  }

  function labelContainsControl(label) {
    return !!label.querySelector('input, textarea, select, button, [role="button"], [role="textbox"]');
  }

  // v1.4.9 Case B helpers
  function hasBrChild(el) {
    for (const child of el.childNodes) {
      if (child.nodeType === Node.ELEMENT_NODE && child.tagName === 'BR') return true;
    }
    return false;
  }

  function directTextLength(el) {
    let total = 0;
    for (const child of el.childNodes) {
      if (child.nodeType === Node.TEXT_NODE) total += child.nodeValue.trim().length;
    }
    return total;
  }

  // ─── Fragment 抽取 ────────────────────────────────────

  function extractInlineFragments(el) {
    const fragments = [];
    const children = Array.from(el.childNodes);
    let runStart = null;
    let runEnd = null;

    const flushRun = () => {
      if (!runStart) return;
      let text = '';
      let n = runStart;
      while (n) {
        text += n.textContent || '';
        if (n === runEnd) break;
        n = n.nextSibling;
      }
      const trimmed = text.trim();
      // v1.2.0: 已翻譯成中文的 fragment 不再重複收集
      // （fragment 注入後父元素不帶 data-shinkansen-translated，
      //   若不在此過濾，SPA observer rescan 會無限迴圈）
      if (trimmed.length >= 2 && SK.isSimplifiedChinese(trimmed)) {
        runStart = null;
        runEnd = null;
        return;
      }
      if (/[A-Za-zÀ-ÿ\u0400-\u04FF\u3400-\u9fff0-9]/.test(text)) {
        fragments.push({
          kind: 'fragment',
          el,
          startNode: runStart,
          endNode: runEnd,
        });
      }
      runStart = null;
      runEnd = null;
    };

    for (const child of children) {
      if (SK.isInlineRunNode(child)) {
        if (!runStart) runStart = child;
        runEnd = child;
      } else {
        flushRun();
      }
    }
    flushRun();
    return fragments;
  }

  // ─── collectParagraphs ────────────────────────────────

  SK.collectParagraphs = function collectParagraphs(root, stats) {
    root = root || document.body;
    stats = stats || null;

    const results = [];
    const seen = new Set();
    const fragmentExtracted = new Set();

    const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT, {
      acceptNode(el) {
        if (SK.HARD_EXCLUDE_TAGS.has(el.tagName)) {
          if (stats) stats.hardExcludeTag = (stats.hardExcludeTag || 0) + 1;
          return NodeFilter.FILTER_REJECT;
        }
        if (el.tagName === 'PRE' && el.querySelector('code')) {
          if (stats) stats.hardExcludeTag = (stats.hardExcludeTag || 0) + 1;
          return NodeFilter.FILTER_REJECT;
        }
        if (el.hasAttribute('data-shinkansen-translated')) {
          if (stats) stats.alreadyTranslated = (stats.alreadyTranslated || 0) + 1;
          return NodeFilter.FILTER_REJECT;
        }
        // v1.1.9: 統一使用 BLOCK_TAGS_SET.has() 取代舊版 BLOCK_TAGS.includes()
        if (!SK.BLOCK_TAGS_SET.has(el.tagName)) {
          if (stats) stats.notBlockTag = (stats.notBlockTag || 0) + 1;
          // v1.4.7 / v1.4.9: 非 block-tag 容器（DIV、SECTION 等）的補抓邏輯。
          // 典型案例：XenForo <div class="bbWrapper">
          //   Case A: "intro"<br>"Pros:"<ul><li>...</li></ul>"Overall..."
          //   Case B: "段落一"<br><br>"段落二"
          // DIV 不在 BLOCK_TAGS_SET → 以前直接 FILTER_SKIP，text node 完全不可見。
          if (!fragmentExtracted.has(el) && !isInsideExcludedContainer(el)) {
            let hasDirectText = false;
            for (const child of el.childNodes) {
              if (child.nodeType === Node.TEXT_NODE && child.nodeValue.trim().length >= 2) {
                hasDirectText = true;
                break;
              }
            }
            if (hasDirectText && SK.containsBlockDescendant(el)) {
              // Case A (v1.4.7)：有 block 子孫 → 抽 inline fragment
              fragmentExtracted.add(el);
              const frags = extractInlineFragments(el);
              for (const f of frags) {
                results.push(f);
                seen.add(f.startNode);
                if (stats) stats.fragmentUnit = (stats.fragmentUnit || 0) + 1;
              }
            } else if (
              // Case B (v1.4.9)：純文字 + BR、無 block 子孫 → 整體當 element 單元
              // 4 個條件全成立才匹配，避免誤抓 inline element / leaf-content-div / nav 短連結
              // / 麵包屑（每條對應一個既有 spec：detect-leaf-content-div /
              // detect-nav-anchor-threshold / detect-nav-content）
              SK.CONTAINER_TAGS.has(el.tagName) &&
              !seen.has(el) &&
              hasBrChild(el) &&
              directTextLength(el) >= 20 &&
              isCandidateText(el)
            ) {
              results.push({ kind: 'element', el });
              seen.add(el);
              if (stats) stats.containerWithBr = (stats.containerWithBr || 0) + 1;
            } else if (
              // Case C (v1.4.19)：container 有直接文字 + inline 元素（如 <a>），
              // 無 block 子孫、無 BR → 抽 inline fragment
              // 典型案例：XenForo bbWrapper "<p>text</p>" 以外的純行內段落：
              //   "There is actually <a>some evidence</a> to support..."
              // Case A 因 !containsBlock 失敗，Case B 因 !hasBR 失敗 → 整段被跳過。
              // directTextLength >= 20 確保非 nav 短連結（nav 的文字在 <a> 內，直接文字長度趨近 0）
              SK.CONTAINER_TAGS.has(el.tagName) &&
              !seen.has(el) &&
              hasDirectText &&
              directTextLength(el) >= 20 &&
              isCandidateText(el)
            ) {
              fragmentExtracted.add(el);
              const frags = extractInlineFragments(el);
              for (const f of frags) {
                results.push(f);
                seen.add(f.startNode);
                if (stats) stats.inlineMixedFragment = (stats.inlineMixedFragment || 0) + 1;
              }
            }
          }
          return NodeFilter.FILTER_SKIP;
        }
        if (isInsideExcludedContainer(el)) {
          if (stats) stats.excludedContainer = (stats.excludedContainer || 0) + 1;
          return NodeFilter.FILTER_REJECT;
        }
        if (!SK.WIDGET_CHECK_EXEMPT_TAGS.has(el.tagName) && isInteractiveWidgetContainer(el)) {
          if (stats) stats.interactiveWidget = (stats.interactiveWidget || 0) + 1;
          return NodeFilter.FILTER_REJECT;
        }
        if (!SK.isVisible(el)) {
          if (stats) stats.invisible = (stats.invisible || 0) + 1;
          return NodeFilter.FILTER_REJECT;
        }
        // v1.4.20: block element 同時有功能性媒體（img/picture/video）＋CONTAINER_TAGS 直屬子容器
        // = 媒體卡片模式（附件清單、圖片庫 item）。
        // 若整體收進來翻，injectIntoTarget 走 clean-slate 會清空所有子元素（含 img），
        // 圖片直接消失。改為 FILTER_SKIP，讓 walker 往裡找真正可翻的葉節點。
        // 典型案例：XenForo 附件 LI：li > [a.file-preview > img, div.file-content]
        // 注意：刻意用 img/picture/video 而非 containsMedia（後者含 svg/canvas/audio），
        // 避免誤傷含 SVG icon 的標題（如 Substack h2.header-anchor-post 內有 SVG + div.anchor）。
        if (
          el.querySelector('img, picture, video') &&
          Array.from(el.children).some(c => SK.CONTAINER_TAGS.has(c.tagName))
        ) {
          if (stats) stats.mediaCardSkip = (stats.mediaCardSkip || 0) + 1;
          return NodeFilter.FILTER_SKIP;
        }
        if (SK.containsBlockDescendant(el)) {
          if (stats) stats.hasBlockDescendant = (stats.hasBlockDescendant || 0) + 1;
          if (!fragmentExtracted.has(el)) {
            fragmentExtracted.add(el);
            const frags = extractInlineFragments(el);
            for (const f of frags) {
              results.push(f);
              seen.add(f.startNode);
              if (stats) stats.fragmentUnit = (stats.fragmentUnit || 0) + 1;
            }
          }
          return NodeFilter.FILTER_SKIP;
        }
        if (!isCandidateText(el)) {
          if (stats) stats.notCandidateText = (stats.notCandidateText || 0) + 1;
          return NodeFilter.FILTER_REJECT;
        }
        // v1.4.17: Block element 有 CONTAINER_TAGS 直屬子容器，且容器內有直屬 <A> 連結時，
        // 改為只捕捉 <A> 連結本身（而非整個 block）。
        // 原因：若把整個 block（如 TD）當一個翻譯單元，injectIntoTarget 走 clean-slate 路徑
        // 會清空 TD 的全部子元素，包含不需翻譯的相鄰容器（如 TD > DIV.smallfont > SPAN.author）。
        // 典型案例：vBulletin forumdisplay：
        //   td > div → a[thread_title] + div.smallfont → span(author)
        // Gemini 翻完 thread title 後 slot 1（作者名）被丟掉 → clean-slate 把整個 TD 清空
        // → 作者 ID 消失。改為只翻 A 連結，TD 結構完全保留。
        if (!fragmentExtracted.has(el)) {
          const containerKids = Array.from(el.children).filter(c =>
            SK.CONTAINER_TAGS.has(c.tagName));
          if (containerKids.length > 0) {
            let capturedLinks = 0;
            for (const container of containerKids) {
              for (const child of Array.from(container.children)) {
                if (child.tagName !== 'A') continue;
                if (seen.has(child)) continue;
                if (child.hasAttribute('data-shinkansen-translated')) continue;
                if (!SK.isVisible(child)) continue;
                if (!isCandidateText(child)) continue;
                results.push({ kind: 'element', el: child });
                seen.add(child);
                capturedLinks++;
                if (stats) stats.blockContainerLink = (stats.blockContainerLink || 0) + 1;
              }
            }
            if (capturedLinks > 0) {
              fragmentExtracted.add(el);
              if (stats) stats.skipBlockWithContainer = (stats.skipBlockWithContainer || 0) + 1;
              return NodeFilter.FILTER_SKIP;
            }
          }
        }
        if (stats) stats.acceptedByWalker = (stats.acceptedByWalker || 0) + 1;
        return NodeFilter.FILTER_ACCEPT;
      },
    });
    let node;
    while ((node = walker.nextNode())) {
      results.push({ kind: 'element', el: node });
      seen.add(node);
    }

    // 補抓 selector 指定的特殊元素
    document.querySelectorAll(SK.INCLUDE_BY_SELECTOR).forEach(el => {
      if (seen.has(el)) return;
      if (el.hasAttribute('data-shinkansen-translated')) return;
      if (isInsideExcludedContainer(el)) return;
      if (isInteractiveWidgetContainer(el)) return;
      if (!SK.isVisible(el)) return;
      if (!isCandidateText(el)) return;
      if (stats) stats.includedBySelector = (stats.includedBySelector || 0) + 1;
      results.push({ kind: 'element', el });
    });

    // v0.42: leaf content anchor 補抓
    document.querySelectorAll('a').forEach(a => {
      if (seen.has(a)) return;
      if (a.hasAttribute('data-shinkansen-translated')) return;
      let cur = a.parentElement;
      let hasBlockAncestor = false;
      while (cur && cur !== document.body) {
        if (SK.BLOCK_TAGS_SET.has(cur.tagName)) { hasBlockAncestor = true; break; }
        cur = cur.parentElement;
      }
      if (hasBlockAncestor) return;
      if (SK.containsBlockDescendant(a)) return;
      if (isInsideExcludedContainer(a)) return;
      if (isInteractiveWidgetContainer(a)) return;
      if (!SK.isVisible(a)) return;
      if (!isCandidateText(a)) return;
      const txt = (a.innerText || '').trim();
      if (txt.length < 20) return;
      if (stats) stats.leafContentAnchor = (stats.leafContentAnchor || 0) + 1;
      results.push({ kind: 'element', el: a });
      seen.add(a);
    });

    document.querySelectorAll('footer a, [role="contentinfo"] a').forEach(a => {
      if (seen.has(a)) return;
      if (a.hasAttribute('data-shinkansen-translated')) return;
      if (SK.containsBlockDescendant(a)) return;
      if (isInsideExcludedContainer(a)) return;
      if (!SK.isVisible(a)) return;
      if (!isCandidateText(a)) return;
      if (stats) stats.footerAnchor = (stats.footerAnchor || 0) + 1;
      results.push({ kind: 'element', el: a });
      seen.add(a);
    });

    // v1.4.22: text-bearing buttons must be translatable too.
    // Keep widget containers skipped, but capture the button label itself so
    // dropdown arrows/icons and click handlers remain intact.
    document.querySelectorAll('button, [role="button"]').forEach(button => {
      if (seen.has(button)) return;
      if (button.hasAttribute('data-shinkansen-translated')) return;
      if (isInsideExcludedContainer(button) && !isNavigationUi(button)) return;
      if (isInsideSkippedInteractiveWidget(button)) return;
      if (!SK.isVisible(button)) return;
      if (!isCandidateText(button)) return;

      const labelEl = findButtonLabelElement(button);
      if (labelEl && !seen.has(labelEl) && !labelEl.hasAttribute('data-shinkansen-translated')) {
        results.push({ kind: 'element', el: labelEl });
        seen.add(labelEl);
        if (stats) stats.buttonLabel = (stats.buttonLabel || 0) + 1;
        return;
      }

      const textNode = findDirectButtonTextNode(button);
      if (!textNode || seen.has(textNode)) return;
      results.push({
        kind: 'fragment',
        el: button,
        startNode: textNode,
        endNode: textNode,
      });
      seen.add(textNode);
      if (stats) stats.buttonLabel = (stats.buttonLabel || 0) + 1;
    });

    // Form labels are often outside normal paragraph tags, or wrap an input.
    // Capture only the visible label text so translating it cannot remove form controls.
    document.querySelectorAll('label, legend').forEach(label => {
      if (seen.has(label)) return;
      if (label.hasAttribute('data-shinkansen-translated')) return;
      if (isInsideExcludedContainer(label)) return;
      if (!SK.isVisible(label)) return;
      if (!isCandidateText(label)) return;

      if (!labelContainsControl(label) && !SK.containsBlockDescendant(label)) {
        results.push({ kind: 'element', el: label });
        seen.add(label);
        if (stats) stats.formLabel = (stats.formLabel || 0) + 1;
        return;
      }

      const textNode = findDirectCandidateTextNode(label);
      if (!textNode || seen.has(textNode)) return;
      results.push({
        kind: 'fragment',
        el: label,
        startNode: textNode,
        endNode: textNode,
      });
      seen.add(textNode);
      if (stats) stats.formLabel = (stats.formLabel || 0) + 1;
    });

    // v1.0.8: leaf content element 補抓（CSS-in-JS 框架）
    document.querySelectorAll('div, span').forEach(d => {
      if (seen.has(d)) return;
      if (d.hasAttribute('data-shinkansen-translated')) return;
      if (d.children.length > 0) return;
      let cur = d.parentElement;
      let hasBlockAncestor = false;
      while (cur && cur !== document.body) {
        if (SK.BLOCK_TAGS_SET.has(cur.tagName)) { hasBlockAncestor = true; break; }
        cur = cur.parentElement;
      }
      if (hasBlockAncestor) return;
      if (isInsideExcludedContainer(d)) return;
      if (isInteractiveWidgetContainer(d)) return;
      if (!SK.isVisible(d)) return;
      if (!isCandidateText(d)) return;
      const txt = (d.innerText || '').trim();
      if (txt.length < 20) return;
      if (stats) stats.leafContentDiv = (stats.leafContentDiv || 0) + 1;
      results.push({ kind: 'element', el: d });
      seen.add(d);
    });

    // v1.0.22: grid cell leaf text 補抓
    document.querySelectorAll('table[role="grid"] td').forEach(td => {
      const tdText = (td.innerText || '').trim();
      if (tdText.length < 20) return;
      if (td.hasAttribute('data-shinkansen-translated')) return;

      td.querySelectorAll('*').forEach(el => {
        if (seen.has(el)) return;
        if (el.hasAttribute('data-shinkansen-translated')) return;

        for (const child of el.children) {
          if ((child.innerText || '').trim().length >= 15) return;
        }

        const text = (el.innerText || '').trim();
        if (text.length < 15) return;

        if (!SK.isVisible(el)) return;
        if (!isCandidateText(el)) return;

        if (stats) stats.gridCellLeaf = (stats.gridCellLeaf || 0) + 1;
        results.push({ kind: 'element', el });
        seen.add(el);
      });
    });

    return results;
  };

  // ─── 術語表輸入萃取 ──────────────────────────────────

  SK.extractGlossaryInput = function extractGlossaryInput(units) {
    const parts = [];
    const title = document.title?.trim();
    if (title) parts.push(title);

    for (const unit of units) {
      const el = unit.kind === 'fragment' ? unit.parent : unit.el;
      if (!el) continue;
      const tag = el.tagName;

      if (/^H[1-6]$/.test(tag)) {
        const txt = el.innerText?.trim();
        if (txt) parts.push(txt);
        continue;
      }

      if (tag === 'FIGCAPTION' || tag === 'CAPTION') {
        const txt = el.innerText?.trim();
        if (txt) parts.push(txt);
        continue;
      }

      const fullText = el.innerText?.trim();
      if (!fullText) continue;
      const sentenceMatch = fullText.match(/^[^.!?。！？]*[.!?。！？]/);
      const firstSentence = sentenceMatch ? sentenceMatch[0] : fullText.slice(0, 200);
      if (firstSentence.length >= 10) {
        parts.push(firstSentence);
      }
    }

    return parts.join('\n');
  };

})(window.__SK);
