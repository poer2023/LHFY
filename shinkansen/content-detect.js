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

  const LETTER_RE = /\p{L}/u;
  const HAN_RE = /\p{Script=Han}/u;

  /**
   * Text-level candidate predicate shared by element, fragment and attribute
   * detection. Mixed Simplified Chinese + foreign text remains eligible: the
   * Chinese portion being dominant must not hide an untranslated product name,
   * CTA, status or accessibility label.
   */
  SK.isCandidateTextValue = function isCandidateTextValue(text) {
    const value = String(text || '').trim();
    if (value.length < 2) return false;

    let hasLetter = false;
    let hasNonHanLetter = false;
    for (const ch of value) {
      if (!LETTER_RE.test(ch)) continue;
      hasLetter = true;
      if (!HAN_RE.test(ch)) hasNonHanLetter = true;
    }
    if (!hasLetter) return false;
    if (hasNonHanLetter) return true;
    return !SK.isSimplifiedChinese(value);
  };

  function isCandidateText(el) {
    return SK.isCandidateTextValue(el?.innerText || el?.textContent || '');
  }

  // ─── 容器排除 ─────────────────────────────────────────

  function isInsideExcludedContainer(el) {
    let cur = el;
    while (cur && cur !== document.body) {
      // YouTube 字幕由 content-youtube.js 的时间窗口通道独占处理。普通网页翻译
      // 若扫到播放器当下的一帧，只会留下短暂中文并与动态字幕互相覆盖，造成
      // “看似翻过、字幕模块其实没启动”的假象。
      if (cur.matches?.('.ytp-caption-window-container, .ytp-caption-segment')) return true;
      const tag = cur.tagName;
      if (tag && SK.SEMANTIC_CONTAINER_EXCLUDE_TAGS.has(tag)) return true;
      const role = cur.getAttribute && cur.getAttribute('role');
      if (role && SK.EXCLUDE_ROLES.has(role)) return true;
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

  const BREADCRUMB_UI_SELECTOR = [
    '[aria-label*="breadcrumb" i]',
    '[id*="breadcrumb" i]',
    '[class*="breadcrumb" i]',
    '[data-testid*="breadcrumb" i]',
    '[data-slot*="breadcrumb" i]',
  ].join(',');

  // Navigation context still receives a dedicated translation hint, but short
  // ordinary links are no longer dropped solely because they are under the old
  // article-length threshold. Modern component galleries and dashboards often
  // render section labels as small standalone anchors outside <nav>.
  const PRIMARY_NAV_UI_SELECTOR = [
    'header',
    '[role="banner"]',
    '#main-nav',
    '#primary-nav',
    '#site-nav',
    '#global-nav',
    '#top-nav',
    '[id$="-main-nav"]',
    '[id$="-primary-nav"]',
    '[id$="-site-nav"]',
    '[id$="-global-nav"]',
    '[id$="-top-nav"]',
    '[id$="-sub-nav"]',
    '[class~="main-nav"]',
    '[class~="primary-nav"]',
    '[class~="site-nav"]',
    '[class~="global-nav"]',
    '[class~="top-nav"]',
    '[class~="sub-nav"]',
    'nav[aria-label*="main" i]',
    'nav[aria-label*="primary" i]',
    'nav[aria-label*="site" i]',
    'nav[aria-label*="global" i]',
    '[role="navigation"][aria-label*="main" i]',
    '[role="navigation"][aria-label*="primary" i]',
    '[role="navigation"][aria-label*="site" i]',
    '[role="navigation"][aria-label*="global" i]',
    '[data-slot="navigation-menu"]',
  ].join(',');

  function isPrimaryNavigationUi(el) {
    if (!el?.closest) return false;
    if (el.closest(BREADCRUMB_UI_SELECTOR)) return false;
    return !!el.closest(PRIMARY_NAV_UI_SELECTOR);
  }

  function isNavigationUi(el) {
    return !!el.closest?.(BREADCRUMB_UI_SELECTOR) || isPrimaryNavigationUi(el) ||
      !!el.closest?.('nav, [role="navigation"], [aria-haspopup="menu"], [data-slot="dropdown-menu-trigger"]');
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
      if (!SK.isCandidateTextValue(text)) continue;
      return child;
    }
    return null;
  }

  function findDirectCandidateTextNode(el) {
    for (const child of el.childNodes) {
      if (child.nodeType !== Node.TEXT_NODE) continue;
      const text = (child.nodeValue || '').trim();
      if (!SK.isCandidateTextValue(text)) continue;
      return child;
    }
    return null;
  }

  function isActionLikeLink(anchor) {
    if (anchor.getAttribute('role') === 'button') return true;
    const style = anchor.ownerDocument?.defaultView?.getComputedStyle?.(anchor);
    const display = style?.display || '';
    if (display === 'flex' || display === 'inline-flex') return true;
    const rect = anchor.getBoundingClientRect?.();
    return !!rect && rect.height >= 32 && rect.width >= 48;
  }

  function labelContainsControl(label) {
    return !!label.querySelector('input, textarea, select, button, [role="button"], [role="textbox"]');
  }

  const SAFE_UI_LEAF_CONTEXT_SELECTOR = [
    'footer',
    '[role="contentinfo"]',
    'header',
    '[role="banner"]',
    '[role="search"]',
    '[role="grid"]',
    'nav',
    '[role="navigation"]',
    'button',
    '[role="button"]',
  ].join(',');

  function isInsideInteractiveWidget(el) {
    let cur = el?.parentElement;
    while (cur && cur !== document.body) {
      if (isInteractiveWidgetContainer(cur)) return true;
      cur = cur.parentElement;
    }
    return false;
  }

  function isSafeUiLeaf(el) {
    return !!el?.closest?.(SAFE_UI_LEAF_CONTEXT_SELECTOR) || isInsideInteractiveWidget(el);
  }

  function isUiContainerDirectTextHost(el) {
    if (!el) return false;
    if (SK.CONTAINER_TAGS.has(el.tagName)) return true;
    if (el.tagName === 'HEADER' || el.tagName === 'NAV') return true;
    const role = el.getAttribute?.('role');
    return role === 'banner' || role === 'search' || role === 'navigation' ||
      role === 'contentinfo' || role === 'grid';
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
      let allNodesAreTranslated = true;
      while (n) {
        text += n.textContent || '';
        if (!SK.isCurrentTranslatedFragmentNode?.(n)) allNodesAreTranslated = false;
        if (n === runEnd) break;
        n = n.nextSibling;
      }
      const trimmed = text.trim();
      if (allNodesAreTranslated) {
        runStart = null;
        runEnd = null;
        return;
      }
      // v1.2.0: 已翻譯成中文的 fragment 不再重複收集
      // （fragment 注入後父元素不帶 data-shinkansen-translated，
      //   若不在此過濾，SPA observer rescan 會無限迴圈）
      if (trimmed.length >= 2 && !SK.isCandidateTextValue(trimmed)) {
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

  // ─── Translation roots (document + recursively open shadow DOM) ─────

  const EXTENSION_SHADOW_HOST_IDS = new Set([
    'shinkansen-toast-host',
    'lhfy-selection-translate-host',
  ]);

  function isExtensionOwnedShadowHost(host) {
    if (!host || host.nodeType !== Node.ELEMENT_NODE) return false;
    return EXTENSION_SHADOW_HOST_IDS.has(host.id) ||
      host.hasAttribute('data-shinkansen-extension-root');
  }

  function collectOpenShadowRoots(container, roots) {
    if (!container?.querySelectorAll) return;
    for (const host of Array.from(container.querySelectorAll('*'))) {
      const shadow = host.shadowRoot;
      if (!shadow || shadow.mode !== 'open' || isExtensionOwnedShadowHost(host)) continue;
      roots.push(shadow);
      collectOpenShadowRoots(shadow, roots);
    }
  }

  /**
   * Return the independently queryable roots that make up a page's visible
   * translation surface. An optional document is accepted for same-origin
   * frame auditing; ordinary translation calls use the current document.
   */
  SK.collectTranslationRoots = function collectTranslationRoots(rootDocument = document) {
    const roots = [];
    const body = rootDocument?.body;
    if (!body) return roots;
    roots.push(body);
    collectOpenShadowRoots(body, roots);
    return roots;
  };

  SK.isTranslationUnitVisible = function isTranslationUnitVisible(unit) {
    const el = unit?.el;
    if (!el) return false;
    // Native OPTION elements generally have no layout box of their own. Their
    // visible surface is the containing SELECT, matching collector semantics.
    if (unit.kind === 'attribute' && unit.attribute === 'textContent' && el.tagName === 'OPTION') {
      const select = el.closest?.('select');
      return select ? SK.isVisible(select) : SK.isVisible(el);
    }
    return SK.isVisible(el);
  };

  function scopedQueryAll(root, selector) {
    if (!root?.querySelectorAll) return [];
    const matches = Array.from(root.querySelectorAll(selector));
    if (root.nodeType === Node.ELEMENT_NODE && root.matches?.(selector)) {
      matches.unshift(root);
    }
    return matches;
  }

  function collectUnitTextNodes(unit) {
    if (!unit || unit.kind === 'attribute') return [];
    const nodes = [];
    const addTextNodes = node => {
      if (!node) return;
      if (node.nodeType === Node.TEXT_NODE) {
        if ((node.nodeValue || '').trim()) nodes.push(node);
        return;
      }
      if (node.nodeType !== Node.ELEMENT_NODE) return;
      const walker = node.ownerDocument.createTreeWalker(node, NodeFilter.SHOW_TEXT);
      let textNode;
      while ((textNode = walker.nextNode())) {
        if ((textNode.nodeValue || '').trim()) nodes.push(textNode);
      }
    };

    if (unit.kind !== 'fragment') {
      addTextNodes(unit.el);
      return nodes;
    }

    let node = unit.startNode;
    while (node) {
      addTextNodes(node);
      if (node === unit.endNode) break;
      node = node.nextSibling;
    }
    return nodes;
  }

  function isTextNodeCoveredByCurrentTranslation(textNode) {
    let node = textNode;
    while (node) {
      // Fragment injection records the exact output node generation. This also
      // covers Latin product names intentionally preserved inside a Chinese
      // translation without hiding a later page-owned Text-node replacement.
      if (SK.isCurrentTranslatedFragmentNode?.(node)) return true;
      if (node.nodeType === Node.ELEMENT_NODE &&
          node.hasAttribute?.('data-shinkansen-translated')) {
        const translatedHTML = SK.STATE.translatedHTML.get(node);
        if (translatedHTML !== undefined && node.innerHTML === translatedHTML) return true;
      }
      node = node.parentNode;
    }
    return false;
  }

  /**
   * Enforce one owner per visible Text node. The collector has several safety
   * paths (block element, fragment, short UI leaf); without a final ownership
   * pass a parent element and a child fragment can both enter the same batch.
   * The parent injects first, the child becomes stale, and a fully translated
   * page is then reported below 100%.
   */
  function finalizeTranslationUnits(units, stats) {
    const prepared = [];
    let order = 0;
    for (const unit of units) {
      if (unit.kind === 'attribute') {
        prepared.push({ unit, textNodes: [], order: order++ });
        continue;
      }
      const textNodes = collectUnitTextNodes(unit);
      const coveredTextNodes = textNodes.filter(isTextNodeCoveredByCurrentTranslation);
      if (textNodes.length > 0 && coveredTextNodes.length === textNodes.length) {
        if (stats) stats.currentTranslationCovered = (stats.currentTranslationCovered || 0) + 1;
        continue;
      }

      if (coveredTextNodes.length > 0) {
        const covered = new WeakSet(coveredTextNodes);
        // A translated container can receive a new direct Text node or leaf
        // without replacing its existing output. Translate only those novel
        // Text nodes; re-sending the whole mixed container would rewrite the
        // already translated generation and could replace interactive DOM.
        for (const textNode of textNodes) {
          if (covered.has(textNode)) continue;
          if (!SK.isCandidateTextValue(textNode.nodeValue || '')) continue;
          const parent = textNode.parentNode;
          if (!parent || parent.nodeType !== Node.ELEMENT_NODE) continue;
          prepared.push({
            unit: {
              kind: 'fragment',
              el: parent,
              startNode: textNode,
              endNode: textNode,
              ...(unit.translationContext ? { translationContext: unit.translationContext } : {}),
            },
            textNodes: [textNode],
            order: order++,
          });
        }
        if (stats) stats.partiallyTranslatedSplit = (stats.partiallyTranslatedSplit || 0) + 1;
        continue;
      }
      prepared.push({ unit, textNodes, order: order++ });
    }

    // Prefer a unit that covers the full overlapping subtree. This prevents a
    // short child unit from claiming one Text node first and causing a later
    // parent unit (which also owns additional text) to be discarded wholesale.
    const ranked = prepared
      .filter(entry => entry.unit.kind !== 'attribute')
      .sort((a, b) => b.textNodes.length - a.textNodes.length || a.order - b.order);
    const ownedTextNodes = new WeakSet();
    const selected = new Set();
    for (const entry of ranked) {
      if (entry.textNodes.some(node => ownedTextNodes.has(node))) {
        if (stats) stats.overlappingUnitDeduped = (stats.overlappingUnitDeduped || 0) + 1;
        continue;
      }
      for (const textNode of entry.textNodes) ownedTextNodes.add(textNode);
      selected.add(entry);
    }
    return prepared
      .filter(entry => entry.unit.kind === 'attribute' || selected.has(entry))
      .sort((a, b) => a.order - b.order)
      .map(entry => entry.unit);
  }

  // ─── collectParagraphs ────────────────────────────────

  SK.collectParagraphs = function collectParagraphs(root, stats) {
    stats = stats || null;

    // Explicit roots are strict: no selector may escape to document. The
    // default call scans light DOM and each recursively discovered open shadow
    // root independently because selectors/tree walkers do not cross roots.
    if (!root) {
      const results = [];
      for (const translationRoot of SK.collectTranslationRoots()) {
        results.push(...SK.collectParagraphs(translationRoot, stats));
      }
      return results;
    }
    if (root.nodeType === Node.DOCUMENT_NODE) root = root.body;
    if (!root) return [];

    const results = [];
    const seen = new Set();
    const fragmentExtracted = new Set();
    const hasRepresentedAncestor = (el) => {
      let cur = el?.parentElement;
      while (cur && cur !== document.body) {
        if (seen.has(cur)) return true;
        if (fragmentExtracted.has(cur)) {
          // Some fragment paths cover an inline descendant, while the short
          // landmark/widget path covers only a container's direct Text node.
          // Treat the descendant as represented only when it is actually
          // inside one of that ancestor's recorded fragment ranges.
          for (const unit of results) {
            if (unit.kind !== 'fragment' || unit.el !== cur) continue;
            let node = unit.startNode;
            while (node) {
              if (node === el || (node.nodeType === Node.ELEMENT_NODE && node.contains(el))) {
                return true;
              }
              if (node === unit.endNode) break;
              node = node.nextSibling;
            }
          }
        }
        cur = cur.parentElement;
      }
      return false;
    };

    const rootDocument = root.ownerDocument || document;
    const walker = rootDocument.createTreeWalker(root, NodeFilter.SHOW_ELEMENT, {
      acceptNode(el) {
        if (SK.HARD_EXCLUDE_TAGS.has(el.tagName)) {
          if (stats) stats.hardExcludeTag = (stats.hardExcludeTag || 0) + 1;
          return NodeFilter.FILTER_REJECT;
        }
        if (el.tagName === 'PRE' && el.querySelector('code')) {
          if (stats) stats.hardExcludeTag = (stats.hardExcludeTag || 0) + 1;
          return NodeFilter.FILTER_REJECT;
        }
        if (el.hasAttribute('data-shinkansen-translated') &&
            SK.STATE.translatedHTML.get(el) === el.innerHTML) {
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
            } else if (
              // Landmark/widget containers can expose short direct labels
              // without a paragraph wrapper. Preserve controls and collect
              // only direct text nodes instead of dropping that visible text.
              !seen.has(el) &&
              hasDirectText &&
              isSafeUiLeaf(el) &&
              isUiContainerDirectTextHost(el) &&
              isCandidateText(el)
            ) {
              fragmentExtracted.add(el);
              for (const child of Array.from(el.childNodes)) {
                if (child.nodeType !== Node.TEXT_NODE) continue;
                if (!SK.isCandidateTextValue(child.nodeValue || '')) continue;
                const fragment = {
                  kind: 'fragment',
                  el,
                  startNode: child,
                  endNode: child,
                };
                results.push(fragment);
                seen.add(child);
                if (stats) stats.uiContainerFragment = (stats.uiContainerFragment || 0) + 1;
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
          // Do not translate the widget container as a clean-slate element,
          // but keep descending so safe labels and buttons remain reachable.
          return NodeFilter.FILTER_SKIP;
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
        // A grid cell with structured descendants is a container, not one
        // replaceable sentence. Traverse it and collect its individual leaves;
        // a plain text-only TD remains a safe leaf itself.
        if (el.tagName === 'TD' && el.children.length > 0 && el.closest?.('[role="grid"]')) {
          if (stats) stats.gridCellContainer = (stats.gridCellContainer || 0) + 1;
          return NodeFilter.FILTER_SKIP;
        }
        // A block that contains controls or other hard-excluded descendants
        // cannot be injected as one clean-slate element: serializers omit the
        // excluded subtree, so replacing the parent would delete the control.
        // Extract only safe inline runs and keep walking so button labels and
        // other safe descendants can be translated independently.
        if (SK.HARD_EXCLUDE_SELECTOR && el.querySelector(SK.HARD_EXCLUDE_SELECTOR)) {
          if (!fragmentExtracted.has(el)) {
            fragmentExtracted.add(el);
            const frags = extractInlineFragments(el);
            for (const f of frags) {
              results.push(f);
              seen.add(f.startNode);
              if (stats) stats.controlSafeFragment = (stats.controlSafeFragment || 0) + 1;
            }
          }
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
        // Footer navigation is collected at the anchor leaf below. Accepting a
        // link-only LI here as well would create duplicate units; the LI would
        // replace its anchor first and make the anchor unit stale in the same
        // batch. Descend instead, preserving containers and one unit per label.
        if (
          directTextLength(el) === 0 &&
          el.querySelector('a') &&
          el.closest?.('footer, [role="contentinfo"]')
        ) {
          if (stats) stats.footerLinkContainer = (stats.footerLinkContainer || 0) + 1;
          return NodeFilter.FILTER_SKIP;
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
    scopedQueryAll(root, SK.INCLUDE_BY_SELECTOR).forEach(el => {
      if (seen.has(el)) return;
      if (el.hasAttribute('data-shinkansen-translated')) return;
      if (isInsideExcludedContainer(el)) return;
      if (isInteractiveWidgetContainer(el)) return;
      if (!SK.isVisible(el)) return;
      if (!isCandidateText(el)) return;
      if (stats) stats.includedBySelector = (stats.includedBySelector || 0) + 1;
      results.push({ kind: 'element', el });
    });

    // Standalone leaf anchors: collect every visible candidate regardless of
    // length. Skip only when an ancestor translation unit already represents
    // the same text, which avoids duplicate injection without creating a broad
    // "short UI labels do not count" blind spot.
    scopedQueryAll(root, 'a').forEach(a => {
      if (seen.has(a)) return;
      if (a.hasAttribute('data-shinkansen-translated')) return;
      if (hasRepresentedAncestor(a)) return;
      if (SK.containsBlockDescendant(a)) return;
      if (isInsideExcludedContainer(a)) return;
      if (isInteractiveWidgetContainer(a)) return;
      if (!SK.isVisible(a)) return;
      if (!isCandidateText(a)) return;
      const navigationLink = isNavigationUi(a);
      if (stats) stats.leafContentAnchor = (stats.leafContentAnchor || 0) + 1;
      results.push({
        kind: 'element',
        el: a,
        ...(navigationLink ? { translationContext: 'navigation-label' } : {}),
      });
      seen.add(a);
    });

    // Rich CTA/navigation links keep a separate safe-leaf path so cards with
    // media or nested structure are never replaced as a clean-slate anchor.
    scopedQueryAll(root, 'a').forEach(a => {
      if (seen.has(a)) return;
      if (a.hasAttribute('data-shinkansen-translated')) return;
      if (hasRepresentedAncestor(a)) return;
      if (isInsideExcludedContainer(a) && !isNavigationUi(a)) return;
      if (!SK.isVisible(a)) return;

      if (SK.containsBlockDescendant(a)) {
        // Rich cards often keep their action labels in leaf spans. Translate
        // those labels independently so images and card structure stay intact.
        for (const label of Array.from(a.querySelectorAll('span'))) {
          if (seen.has(label)) continue;
          if (hasSubstantiveElementChild(label)) continue;
          if (!SK.isVisible(label) || !isCandidateText(label)) continue;
          const text = (label.innerText || '').trim();
          if (text.length > 40) continue;
          results.push({ kind: 'element', el: label });
          seen.add(label);
          if (stats) stats.anchorLeafLabel = (stats.anchorLeafLabel || 0) + 1;
        }
        return;
      }

      const text = (a.innerText || '').trim();
      if (text.length < 2 || text.length >= 20) return;
      const navigationLink = isNavigationUi(a);
      if (!isCandidateText(a) || (!navigationLink && !isActionLikeLink(a))) return;
      results.push({
        kind: 'element',
        el: a,
        ...(navigationLink ? { translationContext: 'navigation-label' } : {}),
      });
      seen.add(a);
      if (stats) {
        const statKey = navigationLink ? 'shortNavigationLink' : 'shortActionLink';
        stats[statKey] = (stats[statKey] || 0) + 1;
      }
    });

    scopedQueryAll(root, 'footer a, [role="contentinfo"] a').forEach(a => {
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
    scopedQueryAll(root, 'button, [role="button"]').forEach(button => {
      if (seen.has(button)) return;
      if (button.hasAttribute('data-shinkansen-translated')) return;
      if (isInsideExcludedContainer(button) && !isNavigationUi(button)) return;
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
    scopedQueryAll(root, 'label, legend').forEach(label => {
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

    // Leaf text rendered by CSS-in-JS/component frameworks. Length is not a
    // safety boundary: popovers, status labels and section headings are often
    // only a few characters. Ancestor representation is the actual duplicate
    // guard, so short leaves can be translated without replacing containers.
    scopedQueryAll(root, 'div, span').forEach(d => {
      if (seen.has(d)) return;
      // Case A/C 已把這個容器表示成 fragment 單元時，不能再把整個容器
      // 補抓成 element。否則同一節點會被注入兩次，第二次因原文已變成
      // 譯文而被判定為 stale-unit，造成「1 段失敗」的假警報。
      if (fragmentExtracted.has(d)) return;
      if (d.hasAttribute('data-shinkansen-translated')) return;
      if (d.children.length > 0) return;
      if (hasRepresentedAncestor(d)) return;
      if (isInsideExcludedContainer(d)) return;
      if (isInteractiveWidgetContainer(d)) return;
      if (!SK.isVisible(d)) return;
      if (!isCandidateText(d)) return;
      if (stats) stats.leafContentDiv = (stats.leafContentDiv || 0) + 1;
      results.push({ kind: 'element', el: d });
      seen.add(d);
    });

    // v1.0.22: grid cell leaf text 補抓
    scopedQueryAll(root, 'table[role="grid"] td').forEach(td => {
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

    // Visible text also lives outside text nodes. Represent these values as
    // explicit attribute units so injection never replaces a control, image or
    // option node. aria-labelledby is intentionally omitted because it is an
    // ID reference, not user-facing text.
    const displayAttributes = ['placeholder', 'title', 'aria-label', 'aria-description', 'alt'];
    const attributeSelector = displayAttributes.map(name => `[${name}]`).join(',');
    const seenAttributes = new Map();
    const addAttributeUnit = (el, attribute, statKey = 'attributeUnit') => {
      if (!el || isExtensionOwnedShadowHost(el)) return;
      // The control itself may legitimately be role=textbox; only an excluded
      // ancestor disqualifies its safe display attributes.
      if (el.parentElement && isInsideExcludedContainer(el.parentElement)) return;
      if (!SK.isTranslationUnitVisible({ kind: 'attribute', el, attribute })) return;

      const byElement = seenAttributes.get(el) || new Set();
      if (byElement.has(attribute)) return;

      const unit = { kind: 'attribute', el, attribute };
      const value = SK.getUnitText(unit);
      if (!SK.isCandidateTextValue(value)) return;

      const savedTranslated = SK.STATE.translatedAttributes.get(el)?.get(attribute);
      if (savedTranslated !== undefined && savedTranslated === value) return;

      byElement.add(attribute);
      seenAttributes.set(el, byElement);
      if (isNavigationUi(el)) unit.translationContext = 'navigation-label';
      results.push(unit);
      if (stats) stats[statKey] = (stats[statKey] || 0) + 1;
    };

    scopedQueryAll(root, attributeSelector).forEach(el => {
      for (const attribute of displayAttributes) {
        if (el.hasAttribute(attribute)) addAttributeUnit(el, attribute);
      }
    });

    // Only button-like input values are labels. Text/search/email/password and
    // every other editable value are user data and must never become units.
    scopedQueryAll(root, 'input').forEach(input => {
      const type = String(input.type || '').toLowerCase();
      if (type === 'button' || type === 'submit' || type === 'reset') {
        addAttributeUnit(input, 'value', 'inputValueUnit');
      }
    });

    scopedQueryAll(root, 'option').forEach(option => {
      addAttributeUnit(option, 'textContent', 'optionTextUnit');
    });

    return finalizeTranslationUnits(results, stats);
  };

  function countCurrentTranslatedUnits() {
    let translatedEligible = 0;
    const countedElements = new WeakSet();

    for (const [el, record] of Array.from(SK.STATE.translatedElementRecords || [])) {
      const structurallyLive = record?.epoch === (SK.STATE.translationEpoch || 0) &&
        el?.isConnected &&
        Array.isArray(record.textNodes) &&
        record.textNodes.length > 0 &&
        record.textNodes.every(textNode => textNode?.isConnected);
      const recordCurrent = structurallyLive && SK.isVisible(el) && record.textNodes.every(textNode =>
        SK.isCurrentTranslatedFragmentNode?.(textNode)
      );
      if (recordCurrent) {
        translatedEligible++;
        countedElements.add(el);
      } else if (!structurallyLive) {
        // Keep a connected record whose Text node changed. The page may have
        // replayed the exact source text; Content Guard needs that provenance
        // to repair the node in place without cloning nested controls.
        SK.STATE.translatedElementRecords.delete(el);
      }
    }

    // Compatibility fallback for an exact element snapshot created before the
    // fine-grained record was available. Avoid double-counting normal records.
    for (const [el, translatedHTML] of SK.STATE.translatedHTML) {
      if (countedElements.has(el)) continue;
      if (!el?.isConnected || !SK.isVisible(el) || !el.hasAttribute?.('data-shinkansen-translated')) continue;
      if (el.innerHTML === translatedHTML) translatedEligible++;
    }

    for (const [el, translatedValues] of SK.STATE.translatedAttributes) {
      if (!el?.isConnected) continue;
      for (const [attribute, translatedValue] of translatedValues) {
        const unit = { kind: 'attribute', el, attribute };
        if (SK.isTranslationUnitVisible(unit) &&
            SK.getUnitText(unit) === String(translatedValue || '').trim()) {
          translatedEligible++;
        }
      }
    }

    for (const record of Array.from(SK.STATE.translatedFragmentRecords || [])) {
      const structurallyLive = record?.epoch === (SK.STATE.translationEpoch || 0) &&
        record.parent?.isConnected &&
        Array.isArray(record.textNodes) &&
        record.textNodes.length > 0 &&
        record.textNodes.every(textNode => textNode?.isConnected);
      const current = structurallyLive && SK.isVisible(record.parent) && record.textNodes.every(textNode =>
        SK.isCurrentTranslatedFragmentNode?.(textNode)
      );
      if (current) translatedEligible++;
      else if (!structurallyLive) SK.STATE.translatedFragmentRecords.delete(record);
    }

    return translatedEligible;
  }

  /** Lightweight per-frame audit. Background aggregates all injected frames. */
  SK.auditTranslationCoverage = function auditTranslationCoverage() {
    let residualEligible = 0;
    let shadowRootCount = 0;
    let frameCount = 0;
    let inaccessibleFrameCount = 0;
    const roots = SK.collectTranslationRoots(document);
    shadowRootCount = Math.max(0, roots.length - 1);
    for (const translationRoot of roots) {
      residualEligible += SK.collectParagraphs(translationRoot).length;
      for (const frame of scopedQueryAll(translationRoot, 'iframe, frame')) {
        frameCount++;
        try {
          if (!frame.contentDocument?.body) inaccessibleFrameCount++;
        } catch {
          inaccessibleFrameCount++;
        }
      }
    }
    const translatedEligible = countCurrentTranslatedUnits();
    return {
      translatedEligible,
      residualEligible,
      shadowRootCount,
      frameCount,
      inaccessibleFrameCount,
    };
  };

  // ─── 術語表輸入萃取 ──────────────────────────────────

  SK.extractGlossaryInput = function extractGlossaryInput(units) {
    const parts = [];
    const title = document.title?.trim();
    if (title) parts.push(title);

    for (const unit of units) {
      const el = unit.el;
      if (!el) continue;
      const tag = el.tagName;
      const unitText = SK.getUnitText(unit);

      if (/^H[1-6]$/.test(tag)) {
        if (unitText) parts.push(unitText);
        continue;
      }

      if (tag === 'FIGCAPTION' || tag === 'CAPTION') {
        if (unitText) parts.push(unitText);
        continue;
      }

      const fullText = unitText;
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
