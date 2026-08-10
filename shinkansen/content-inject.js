// content-inject.js — LHFY DOM 注入
// 負責把翻譯結果注入回 DOM：resolveWriteTarget、injectIntoTarget、
// replaceNodeInPlace、replaceTextInPlace、plainTextFallback、fragment 注入。

(function(SK) {

  const STATE = SK.STATE;

  /**
   * 保證同一代 element 只快照一次原始 innerHTML。虚拟列表会复用同一
   * 节点承载全新内容；若当前 DOM 已不再是上次译文，则刷新为新一代原文。
   */
  SK.snapshotOnce = function snapshotOnce(el) {
    const previousTranslation = STATE.translatedHTML.get(el);
    if (!STATE.originalHTML.has(el) ||
        (previousTranslation !== undefined && el.innerHTML !== previousTranslation)) {
      STATE.originalHTML.set(el, el.innerHTML);
    }
  };

  function attributeMapFor(stateMap, el) {
    let values = stateMap.get(el);
    if (!values) {
      values = new Map();
      stateMap.set(el, values);
    }
    return values;
  }

  function captureAttributeSnapshot(el, attribute) {
    if (attribute === 'textContent') {
      return { value: el.textContent || '' };
    }
    if (attribute === 'value') {
      return {
        hadAttribute: el.hasAttribute('value'),
        value: el.getAttribute('value'),
        propertyValue: typeof el.value === 'string' ? el.value : '',
      };
    }
    return {
      hadAttribute: el.hasAttribute(attribute),
      value: el.getAttribute(attribute),
    };
  }

  function readAttributeValue(el, attribute) {
    if (attribute === 'textContent') return el.textContent || '';
    if (attribute === 'value' && typeof el.value === 'string') return el.value;
    return el.getAttribute(attribute);
  }

  function snapshotAttributeSource(el, attribute) {
    const originals = attributeMapFor(STATE.originalAttributes, el);
    const previousTranslation = STATE.translatedAttributes.get(el)?.get(attribute);
    const currentValue = readAttributeValue(el, attribute);

    // A framework may replace a previously translated label with genuinely
    // new source text. Refresh the restore point for that new generation;
    // otherwise "show original" would roll it back to a stale first render.
    if (!originals.has(attribute) ||
        (previousTranslation !== undefined && currentValue !== previousTranslation)) {
      const previousOriginal = originals.get(attribute);
      const snapshot = captureAttributeSnapshot(el, attribute);
      // For button-like inputs a framework can update only the `value` IDL
      // property. Our previous translation still owns the content attribute in
      // that case, so snapshotting it as the next page source would strand an
      // extension-written translation after restore. Preserve the last known
      // page-owned attribute state while advancing only the property source.
      if (attribute === 'value' && previousOriginal &&
          previousTranslation !== undefined &&
          snapshot.propertyValue !== previousTranslation &&
          snapshot.hadAttribute && snapshot.value === previousTranslation) {
        snapshot.hadAttribute = previousOriginal.hadAttribute;
        snapshot.value = previousOriginal.value;
      }
      originals.set(attribute, snapshot);
    }
  }

  function applyAttributeValue(el, attribute, value) {
    if (attribute === 'textContent') {
      el.textContent = value;
      return;
    }
    if (attribute === 'value') {
      el.setAttribute('value', value);
      el.value = value;
      return;
    }
    el.setAttribute(attribute, value);
  }

  function restoreAttributeSnapshot(el, attribute, snapshot) {
    if (attribute === 'textContent') {
      el.textContent = snapshot.value;
      return;
    }
    if (attribute === 'value') {
      if (snapshot.hadAttribute) el.setAttribute('value', snapshot.value ?? '');
      else el.removeAttribute('value');
      if (typeof el.value === 'string') el.value = snapshot.propertyValue ?? '';
      return;
    }
    if (snapshot.hadAttribute) el.setAttribute(attribute, snapshot.value ?? '');
    else el.removeAttribute(attribute);
  }

  function isWithinRestoreRoot(el, root) {
    if (!root) return true;
    if (root.nodeType === Node.DOCUMENT_NODE) return el.ownerDocument === root;
    return el === root || !!root.contains?.(el);
  }

  function collectOwnedNodes(roots) {
    const nodes = [];
    const visit = node => {
      if (!node) return;
      nodes.push(node);
      for (const child of Array.from(node.childNodes || [])) visit(child);
    };
    for (const root of roots || []) visit(root);
    return nodes;
  }

  function snapshotOwnedElements(ownedNodes) {
    return (ownedNodes || [])
      .filter(node => node?.nodeType === Node.ELEMENT_NODE)
      .map(node => ({
        node,
        attributes: new Map(Array.from(node.attributes || [], attr => [attr.name, attr.value])),
      }));
  }

  function elementDescendants(roots) {
    return collectOwnedNodes(roots).filter(node => node?.nodeType === Node.ELEMENT_NODE);
  }

  function findElementCounterpart(source, sourceRoots, targetRoots) {
    if (!source || source.nodeType !== Node.ELEMENT_NODE) return null;
    const targets = elementDescendants(targetRoots).filter(node => node.tagName === source.tagName);
    if (targets.length === 0) return null;
    if (source.id) {
      const byId = targets.filter(node => node.id === source.id);
      if (byId.length === 1) return byId[0];
    }
    for (const name of ['href', 'src', 'name', 'role', 'aria-label']) {
      const value = source.getAttribute?.(name);
      if (!value) continue;
      const matched = targets.filter(node => node.getAttribute?.(name) === value);
      if (matched.length === 1) return matched[0];
    }
    const sources = elementDescendants(sourceRoots).filter(node => node.tagName === source.tagName);
    const index = sources.indexOf(source);
    return index >= 0 ? (targets[index] || null) : (targets.length === 1 ? targets[0] : null);
  }

  function collectNovelAttachments(record) {
    if (!Array.isArray(record?.ownedNodes) || record.ownedNodes.length === 0) return [];
    const owned = new Set(record.ownedNodes);
    const attachments = [];
    const visitOwned = node => {
      for (const child of Array.from(node?.childNodes || [])) {
        if (!owned.has(child)) {
          attachments.push({ node: child, owner: node });
          continue;
        }
        visitOwned(child);
      }
    };
    for (const root of record.insertedNodes || []) {
      if (owned.has(root)) visitOwned(root);
    }
    return attachments;
  }

  function recordOutputIsCurrent(record) {
    return record?.epoch === (STATE.translationEpoch || 0) &&
      record.parent?.isConnected &&
      Array.isArray(record.insertedNodes) &&
      record.insertedNodes.length > 0 &&
      record.insertedNodes.every(node => node?.parentNode === record.parent) &&
      Array.isArray(record.textNodes) &&
      record.textNodes.length > 0 &&
      record.textNodes.every(node =>
        node?.isConnected && SK.isCurrentTranslatedFragmentNode?.(node)
      );
  }

  function restoreRecordedDom(record) {
    if (!recordOutputIsCurrent(record)) return 0;
    const sourceRoots = record.insertedNodes;
    const restoredNodes = (record.originalNodes || []).map(node => node.cloneNode(true));
    const novelAttachments = collectNovelAttachments(record).map(attachment => {
      const candidateReplacement = attachment.node?.nodeType === Node.ELEMENT_NODE
        ? findElementCounterpart(attachment.node, sourceRoots, restoredNodes)
        : null;
      const replacedOwnedNode = candidateReplacement
        ? (record.ownedNodes || []).find(node =>
          node?.nodeType === Node.ELEMENT_NODE &&
          findElementCounterpart(node, sourceRoots, restoredNodes) === candidateReplacement
        )
        : null;
      return {
        ...attachment,
        // A same-id/href sibling can be a genuine new action. Treat it as a
        // replacement only when the corresponding extension-owned descendant
        // actually disappeared from the live output.
        replacementTarget: replacedOwnedNode &&
          (!replacedOwnedNode.isConnected || !record.parent.contains?.(replacedOwnedNode))
          ? candidateReplacement
          : null,
        target: attachment.owner?.nodeType === Node.ELEMENT_NODE
          ? findElementCounterpart(attachment.owner, sourceRoots, restoredNodes)
          : null,
      };
    });
    const deletedOwnedElements = (record.ownedNodes || [])
      .filter(node => node?.nodeType === Node.ELEMENT_NODE &&
        (!node.isConnected || !record.parent.contains?.(node)))
      .map(node => findElementCounterpart(node, sourceRoots, restoredNodes))
      .filter(Boolean);
    const mediaTransplants = (record.preservedMediaNodes || [])
      .filter(node => node?.isConnected && record.parent.contains?.(node))
      .map(node => ({
        node,
        target: findElementCounterpart(node, sourceRoots, restoredNodes),
      }))
      .filter(item => item.target);
    const attributeDeltas = (record.ownedElementSnapshots || []).flatMap(snapshot => {
      if (!snapshot.node?.isConnected) return [];
      const current = new Map(Array.from(snapshot.node.attributes || [], attr => [attr.name, attr.value]));
      const translatedValues = STATE.translatedAttributes.get(snapshot.node);
      const names = new Set(
        [...snapshot.attributes.keys(), ...current.keys()].filter(name => {
          if (snapshot.attributes.get(name) === current.get(name)) return false;
          // Attribute translations have their own exact restore provenance.
          // Never misclassify one as a page-owned delta while transplanting the
          // containing element generation.
          return translatedValues?.get(name) !== current.get(name);
        }),
      );
      if (names.size === 0) return [];
      const target = findElementCounterpart(snapshot.node, sourceRoots, restoredNodes);
      return target ? [{ snapshot, current, names, target }] : [];
    });

    const firstInserted = record.insertedNodes.find(node => node?.parentNode === record.parent) || null;
    for (const restoredNode of restoredNodes) {
      record.parent.insertBefore(restoredNode, firstInserted);
    }

    const replacements = new Map();
    const transplantedNodes = new Set();
    for (const { node, target } of mediaTransplants) {
      if (!target?.parentNode) continue;
      target.parentNode.replaceChild(node, target);
      replacements.set(target, node);
      transplantedNodes.add(node);
    }
    for (const { current, names, target } of attributeDeltas) {
      const liveTarget = replacements.get(target) || target;
      for (const name of names) {
        if (current.has(name)) liveTarget.setAttribute(name, current.get(name));
        else liveTarget.removeAttribute(name);
      }
    }
    const pageReplacements = new Set();
    for (const attachment of novelAttachments) {
      const replacementTarget = replacements.get(attachment.replacementTarget) || attachment.replacementTarget;
      if (replacementTarget?.isConnected) {
        replacementTarget.parentNode.replaceChild(attachment.node, replacementTarget);
        pageReplacements.add(attachment.replacementTarget);
        continue;
      }
      const target = replacements.get(attachment.target) || attachment.target;
      if (target?.isConnected) target.appendChild(attachment.node);
      else record.parent.insertBefore(attachment.node, firstInserted);
    }
    for (const deletedTarget of deletedOwnedElements) {
      if (pageReplacements.has(deletedTarget)) continue;
      const liveTarget = replacements.get(deletedTarget) || deletedTarget;
      if (liveTarget?.parentNode) liveTarget.parentNode.removeChild(liveTarget);
    }
    for (const inserted of record.insertedNodes) {
      if (!transplantedNodes.has(inserted) && inserted.parentNode === record.parent) {
        record.parent.removeChild(inserted);
      }
    }
    return 1;
  }

  function recordOriginalTextValues(record) {
    const values = [];
    for (const node of collectOwnedNodes(record?.originalNodes || [])) {
      if (node?.nodeType !== Node.TEXT_NODE || !(node.nodeValue || '').trim()) continue;
      values.push(node.nodeValue || '');
    }
    return values;
  }

  function restoreRecordedTextNodesInPlace(record) {
    if (record?.epoch !== (STATE.translationEpoch || 0) || !record.parent?.isConnected) return 0;
    if (!Array.isArray(record.textNodes) || !Array.isArray(record.translatedTextValues)) return 0;
    if (record.textNodes.length === 0 || record.textNodes.length !== record.translatedTextValues.length) return 0;
    if (!record.textNodes.every(node => node?.isConnected && record.parent.contains?.(node))) return 0;
    const originals = recordOriginalTextValues(record);
    if (originals.length !== record.textNodes.length) return 0;

    const restoredValues = [];
    for (let index = 0; index < record.textNodes.length; index++) {
      const current = record.textNodes[index].nodeValue || '';
      const translated = record.translatedTextValues[index] || '';
      const original = originals[index] || '';
      if (!translated) return 0;
      if (current === translated) {
        restoredValues.push(original);
      } else if (current.startsWith(translated)) {
        restoredValues.push(original + current.slice(translated.length));
      } else if (current.endsWith(translated)) {
        restoredValues.push(current.slice(0, current.length - translated.length) + original);
      } else {
        return 0;
      }
    }

    record.textNodes.forEach((node, index) => { node.nodeValue = restoredValues[index]; });
    return 1;
  }

  function elementDepth(el) {
    let depth = 0;
    for (let node = el; node?.parentNode; node = node.parentNode) depth++;
    return depth;
  }

  /**
   * Restore exact injected generations in place. Fragment records are handled
   * child-first, so restoring a heading never clones/removes a nested button.
   * Whole-innerHTML fallback remains only for legacy element snapshots that do
   * not have a fine-grained record.
   */
  SK.restoreElementTranslations = function restoreElementTranslations(root) {
    let restored = 0;
    const recordedParents = new Set();
    const records = [
      ...Array.from(STATE.translatedElementRecords || [], ([parent, record]) => ({
        ...record,
        parent,
        recordKind: 'element',
      })),
      ...Array.from(STATE.translatedFragmentRecords || [], record => ({
        ...record,
        recordKind: 'fragment',
      })),
    ].filter(record => isWithinRestoreRoot(record.parent, root))
      .sort((a, b) => elementDepth(b.parent) - elementDepth(a.parent));

    for (const record of records) {
      recordedParents.add(record.parent);
      restored += restoreRecordedDom(record) || restoreRecordedTextNodesInPlace(record);
      if (record.recordKind === 'element') STATE.translatedElementRecords.delete(record.parent);
      else {
        for (const existing of Array.from(STATE.translatedFragmentRecords || [])) {
          if (existing.parent === record.parent &&
              existing.insertedNodes === record.insertedNodes) {
            STATE.translatedFragmentRecords.delete(existing);
            break;
          }
        }
      }
    }

    for (const parent of recordedParents) {
      parent.removeAttribute?.('data-shinkansen-translated');
      STATE.originalHTML.delete(parent);
      STATE.translatedHTML.delete(parent);
    }

    for (const [el, originalHTML] of Array.from(STATE.originalHTML.entries())) {
      if (!isWithinRestoreRoot(el, root)) continue;
      const translatedHTML = STATE.translatedHTML.get(el);
      if (!recordedParents.has(el) &&
          translatedHTML !== undefined && el.innerHTML === translatedHTML) {
        el.innerHTML = originalHTML;
        restored++;
      }
      el.removeAttribute('data-shinkansen-translated');
      STATE.originalHTML.delete(el);
      STATE.translatedHTML.delete(el);
    }

    for (const [el] of Array.from(STATE.translatedElementRecords || [])) {
      if (isWithinRestoreRoot(el, root)) STATE.translatedElementRecords.delete(el);
    }
    for (const record of Array.from(STATE.translatedFragmentRecords || [])) {
      if (isWithinRestoreRoot(record.parent, root)) STATE.translatedFragmentRecords.delete(record);
    }
    return restored;
  };

  /**
   * Restore every translated display attribute (or only those under `root`).
   * This is intentionally separate from innerHTML restoration so callers can
   * use it from normal restore, cancellation and SPA reset paths.
   */
  SK.restoreAttributeTranslations = function restoreAttributeTranslations(root) {
    let restored = 0;
    for (const [el, originals] of Array.from(STATE.originalAttributes.entries())) {
      if (!isWithinRestoreRoot(el, root)) continue;
      const translatedValues = STATE.translatedAttributes.get(el);
      for (const [attribute, snapshot] of originals) {
        const translatedValue = translatedValues?.get(attribute);
        // Preserve a newer page-owned value that arrived after our last
        // translation. Only undo values that are still demonstrably ours.
        if (translatedValue === undefined || readAttributeValue(el, attribute) !== translatedValue) continue;
        restoreAttributeSnapshot(el, attribute, snapshot);
        restored++;
      }
      STATE.originalAttributes.delete(el);
      STATE.translatedAttributes.delete(el);
    }
    return restored;
  };

  function injectAttributeTranslation(unit, translation) {
    const { el, attribute } = unit;
    if (!el || !attribute) return { applied: false, integrity: 'invalid-attribute-unit' };
    const cleaned = String(translation || '').replace(/\s+/g, ' ').trim();
    if (!cleaned) return { applied: false, integrity: 'empty' };
    snapshotAttributeSource(el, attribute);
    applyAttributeValue(el, attribute, cleaned);
    attributeMapFor(STATE.translatedAttributes, el).set(attribute, cleaned);
    return { applied: true, integrity: 'complete' };
  }

  function markTranslatedTextGeneration(root, sourceText, markedNodes = []) {
    if (!root || typeof SK.markTranslatedFragmentNode !== 'function') return markedNodes;
    if (root.nodeType === Node.TEXT_NODE) {
      if ((root.nodeValue || '').trim()) {
        SK.markTranslatedFragmentNode(root, sourceText);
        markedNodes.push(root);
      }
      return markedNodes;
    }
    if (![Node.ELEMENT_NODE, Node.DOCUMENT_FRAGMENT_NODE].includes(root.nodeType)) return markedNodes;
    const walker = root.ownerDocument.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let textNode;
    while ((textNode = walker.nextNode())) {
      if (!(textNode.nodeValue || '').trim()) continue;
      SK.markTranslatedFragmentNode(textNode, sourceText);
      markedNodes.push(textNode);
    }
    return markedNodes;
  }
  SK.markTranslatedTextGeneration = markTranslatedTextGeneration;

  SK.refreshTranslatedElementGeneration = function refreshTranslatedElementGeneration(el, sourceText = '') {
    const textNodes = markTranslatedTextGeneration(el, sourceText, []);
    const existing = STATE.translatedElementRecords?.get(el) || {};
    const insertedNodes = Array.from(el.childNodes);
    const ownedNodes = collectOwnedNodes(insertedNodes);
    STATE.translatedElementRecords?.set(el, {
      ...existing,
      parent: el,
      textNodes,
      insertedNodes,
      ownedNodes,
      ownedElementSnapshots: snapshotOwnedElements(ownedNodes),
      translatedTextValues: textNodes.map(node => node.nodeValue || ''),
      sourceText: sourceText || existing.sourceText || '',
      epoch: STATE.translationEpoch || 0,
    });
    return textNodes;
  };

  function recordElementTranslation(el, sourceText, originalNodes, preservedMediaNodes) {
    // Record exact output Text-node generations as well as the whole-element
    // snapshot. If a framework appends one new label inside this container,
    // the existing translated words stay covered while only the novel node is
    // returned to the dynamic collector.
    STATE.translatedElementRecords?.set(el, {
      parent: el,
      originalNodes,
      preservedMediaNodes,
      sourceText: sourceText || '',
    });
    SK.refreshTranslatedElementGeneration(el, sourceText);
    el.setAttribute('data-shinkansen-translated', '1');
    STATE.translatedHTML.set(el, el.innerHTML);
  }

  /**
   * 「注入目標解析」——回答「要把譯文寫到哪個元素?」
   * 預設值是 el 本身。唯一例外：el 自己 computed font-size 趨近 0（MJML 模板）。
   */
  function resolveWriteTarget(el) {
    const win = el.ownerDocument?.defaultView;
    const cs = win?.getComputedStyle?.(el);
    const px = cs ? parseFloat(cs.fontSize) : NaN;
    if (Number.isFinite(px) && px < 1) {
      const walker = el.ownerDocument.createTreeWalker(
        el,
        NodeFilter.SHOW_ELEMENT,
        {
          acceptNode(node) {
            if (node === el) return NodeFilter.FILTER_SKIP;
            if (SK.isPreservableInline(node) || SK.isAtomicPreserve(node)) {
              return NodeFilter.FILTER_REJECT;
            }
            const dcs = win?.getComputedStyle?.(node);
            const dpx = dcs ? parseFloat(dcs.fontSize) : NaN;
            if (Number.isFinite(dpx) && dpx >= 1) {
              return NodeFilter.FILTER_ACCEPT;
            }
            return NodeFilter.FILTER_SKIP;
          },
        }
      );
      const found = walker.nextNode();
      if (found) return found;
    }
    return el;
  }

  /**
   * 「注入」helper——回答「要怎麼把譯文寫進 target?」
   * (A) Clean slate 預設：清空 target 後 append content。
   * (B) Media-preserving 例外：target 含媒體元素，且無 CONTAINER_TAGS 直屬子元素時，
   *     就地替換最長文字節點（保留媒體位置）。
   *     若 target 有 DIV/SECTION 等容器直屬子元素（如 vBulletin TD > DIV+HR+DIV），
   *     文字節點分散於不同結構子容器，media-preserving 路徑會把譯文塞進最長文字
   *     所在的子容器，導致其他結構元素（HR、標題 DIV）殘留在錯誤位置（HR 跑到標題上面）。
   *     這種情況改走 clean-slate，讓 deserialize 後的 fragment 依正確順序填入 target。
   *     （v1.4.14 修正 vBulletin 論壇貼文標題翻譯後分隔線位置顛倒）
   */
  function injectIntoTarget(target, content) {
    const isString = typeof content === 'string';

    // (B) 條件：含媒體 && target 無 CONTAINER_TAGS 直屬子元素
    const hasContainerChild = Array.from(target.children).some(c =>
      SK.CONTAINER_TAGS.has(c.tagName));
    if (SK.containsMedia(target) && !hasContainerChild) {
      // (B) media-preserving path
      if (!isString) {
        let fragHasBr = false;
        const fw = document.createTreeWalker(content, NodeFilter.SHOW_ELEMENT);
        let fn;
        while ((fn = fw.nextNode())) {
          if (fn.tagName === 'BR') { fragHasBr = true; break; }
        }
        if (fragHasBr) {
          const oldBrs = target.querySelectorAll('br');
          for (const br of oldBrs) if (br.parentNode) br.parentNode.removeChild(br);
        }
      }
      const node = isString ? target.ownerDocument.createTextNode(content) : content;
      const textNodes = SK.collectVisibleTextNodes(target);
      if (textNodes.length === 0) {
        target.appendChild(node);
        return;
      }
      const main = SK.findLongestTextNode(textNodes);
      for (const t of textNodes) {
        if (t === main) continue;
        t.nodeValue = '';
        // v1.2.2: 清空文字後，若父 inline 元素（如 <a>）因此變成空殼，向上逐層移除，
        // 避免留下看不見的空連結殼（Gmail Team Picks 連結消失 bug 的根因）
        let p = t.parentNode;
        while (p && p !== target) {
          if (p.textContent.trim() === '' && !SK.containsMedia(p)) {
            const gp = p.parentNode;
            if (!gp) break;
            gp.removeChild(p);
            p = gp;
          } else {
            break;
          }
        }
      }
      const parent = main.parentNode;
      if (parent) {
        parent.insertBefore(node, main);
        parent.removeChild(main);
      } else {
        target.appendChild(node);
      }
      return;
    }

    // (A) clean slate path
    while (target.firstChild) target.removeChild(target.firstChild);
    if (isString) {
      target.textContent = content;
    } else {
      target.appendChild(content);
    }
  }

  /**
   * 把含 \n 的純文字譯文做成 DocumentFragment。
   */
  function buildFragmentFromTextWithBr(text) {
    const frag = document.createDocumentFragment();
    const parts = text.split('\n');
    for (let i = 0; i < parts.length; i++) {
      if (parts[i]) frag.appendChild(document.createTextNode(parts[i]));
      if (i < parts.length - 1) frag.appendChild(document.createElement('br'));
    }
    return frag;
  }

  /**
   * slot 配對失敗 fallback 用的純文字注入。
   */
  function plainTextFallback(el, cleaned) {
    const target = resolveWriteTarget(el);
    injectIntoTarget(target, cleaned);
  }

  /**
   * 無 slots 路徑的純文字注入。
   */
  function replaceTextInPlace(el, translation) {
    if (translation && translation.includes('\n')) {
      const frag = buildFragmentFromTextWithBr(translation);
      replaceNodeInPlace(el, frag);
      return;
    }
    const target = resolveWriteTarget(el);
    injectIntoTarget(target, translation);
  }

  /**
   * slots 路徑的 fragment 注入。
   */
  function replaceNodeInPlace(el, frag) {
    const target = resolveWriteTarget(el);
    injectIntoTarget(target, frag);
  }

  function normalizeMatchText(text) {
    return String(text || '').replace(/\s+/g, ' ').trim();
  }

  function rangeText(startNode, endNode) {
    if (!startNode || !endNode) return '';
    let text = '';
    let node = startNode;
    while (node) {
      text += node.textContent || '';
      if (node === endNode) break;
      node = node.nextSibling;
    }
    return text;
  }

  function matchingFragmentRanges(el, expectedText) {
    const matches = [];
    let start = null;
    let end = null;
    const flush = () => {
      if (start && normalizeMatchText(rangeText(start, end)) === expectedText) {
        matches.push({ startNode: start, endNode: end });
      }
      start = null;
      end = null;
    };
    for (const child of Array.from(el.childNodes || [])) {
      if (SK.isInlineRunNode(child)) {
        if (!start) start = child;
        end = child;
      } else {
        flush();
      }
    }
    flush();
    return matches;
  }

  function candidateElementsFor(originalEl) {
    if (!originalEl?.tagName) return [];
    const doc = originalEl.ownerDocument || document;
    const originalClass = typeof originalEl.className === 'string' ? originalEl.className : '';
    const currentRoot = originalEl.getRootNode?.();
    let roots;
    if (
      currentRoot?.querySelectorAll &&
      (currentRoot.nodeType === Node.DOCUMENT_NODE || currentRoot.nodeType === Node.DOCUMENT_FRAGMENT_NODE)
    ) {
      roots = [currentRoot.nodeType === Node.DOCUMENT_NODE ? (currentRoot.body || currentRoot) : currentRoot];
    } else {
      // A detached node no longer remembers its former shadow root. Search all
      // page translation roots rather than silently falling back to light DOM.
      roots = SK.collectTranslationRoots?.(doc) || [doc.body || doc];
    }
    const all = [];
    for (const root of roots) {
      all.push(...Array.from(root.querySelectorAll(originalEl.tagName.toLowerCase())));
    }
    if (!originalClass) return all;
    const sameClass = all.filter(el => el.className === originalClass);
    return sameClass.length > 0 ? sameClass : all;
  }

  /**
   * React hydration and SPA updates may replace nodes while the provider request
   * is in flight. Rebind only when the captured source identifies one unique
   * live target; ambiguity is reported as stale instead of translating the
   * wrong element.
   */
  function resolveLiveUnit(unit, sourceText) {
    if (!unit?.el) return null;
    const expected = normalizeMatchText(sourceText);

    if (unit.kind === 'attribute') {
      const currentText = normalizeMatchText(SK.getUnitText(unit));
      if (unit.el.isConnected && (!expected || currentText === expected)) {
        return { unit, recovered: false };
      }
      if (!expected) return null;
      const matches = candidateElementsFor(unit.el).filter(el =>
        el.isConnected && normalizeMatchText(SK.getUnitText({ ...unit, el })) === expected
      );
      if (matches.length !== 1) return null;
      return { unit: { ...unit, el: matches[0] }, recovered: true };
    }

    if (unit.kind !== 'fragment') {
      if (unit.el.isConnected && (!expected || normalizeMatchText(unit.el.innerText || unit.el.textContent) === expected)) {
        return { unit, recovered: false };
      }
      if (!expected) return null;
      const matches = candidateElementsFor(unit.el).filter(el =>
        el.isConnected && normalizeMatchText(el.innerText || el.textContent) === expected
      );
      if (matches.length !== 1) return null;
      return { unit: { ...unit, el: matches[0] }, recovered: true };
    }

    const currentRangeIsLive = unit.startNode
      && unit.endNode
      && unit.startNode.parentNode === unit.el
      && unit.endNode.parentNode === unit.el;
    if (currentRangeIsLive && (!expected || normalizeMatchText(rangeText(unit.startNode, unit.endNode)) === expected)) {
      return { unit, recovered: false };
    }
    if (!expected) return null;

    const parents = unit.el.isConnected ? [unit.el] : candidateElementsFor(unit.el);
    const matches = [];
    for (const parent of parents) {
      if (!parent.isConnected) continue;
      for (const range of matchingFragmentRanges(parent, expected)) {
        matches.push({ parent, ...range });
      }
    }
    if (matches.length !== 1) return null;
    const match = matches[0];
    return {
      unit: {
        ...unit,
        el: match.parent,
        startNode: match.startNode,
        endNode: match.endNode,
      },
      recovered: true,
    };
  }

  // ─── 主注入函式 ───────────────────────────────────────

  /**
   * ok=false fallback: LLM 丟掉佔位符時，嘗試從原始 DOM 找回 <a> slot 的文字，
   * 在譯文中重新定位並包回 <a> 標籤，還原連結結構。
   * 僅處理 <a> slot；slot 文字必須完整出現在譯文中才做，否則 return null。
   *
   * 範例（Dhruv Team Picks）：
   *   原文: "Dhruv's been having fun with this little ⟦0⟧Kodak Charmera⟦/0⟧ keychain."
   *   LLM 回: "Dhruv 最近都在玩這個超可愛的 Kodak Charmera 鑰匙圈。"  (slot 丟掉)
   *   → 找到 "Kodak Charmera" → frag: TEXT + A("Kodak Charmera") + TEXT
   */
  function tryRecoverLinkSlots(el, text, slots) {
    // 找出所有 <a> slot 的 index
    const linkSlotIdxs = [];
    for (let i = 0; i < slots.length; i++) {
      const s = slots[i];
      if (s && s.nodeType === Node.ELEMENT_NODE && s.tagName === 'A') {
        linkSlotIdxs.push(i);
      }
    }
    if (linkSlotIdxs.length === 0) return null;

    // 從原始 DOM 取得每個 <a> 的原始文字（按 DOM 順序）
    const originalAnchors = Array.from(el.querySelectorAll('a'));

    let remaining = text;
    const parts = [];
    let anyFound = false;
    let slotPtr = 0;

    for (const anchor of originalAnchors) {
      const linkText = (anchor.textContent || '').trim();
      if (linkText.length < 2) continue; // 太短容易誤判
      const pos = remaining.indexOf(linkText);
      if (pos === -1) continue; // 找不到則跳過，不強行猜位置

      const matchIdx = linkSlotIdxs[slotPtr];
      if (matchIdx === undefined) continue;

      if (pos > 0) parts.push({ type: 'text', content: remaining.slice(0, pos) });
      parts.push({ type: 'link', content: linkText, slotIdx: matchIdx });
      remaining = remaining.slice(pos + linkText.length);
      anyFound = true;
      slotPtr++;
    }

    if (!anyFound) return null;
    if (remaining) parts.push({ type: 'text', content: remaining });

    // 建立 DocumentFragment
    const frag = document.createDocumentFragment();
    for (const part of parts) {
      if (part.type === 'text') {
        if (part.content) frag.appendChild(document.createTextNode(part.content));
      } else {
        const shell = slots[part.slotIdx].cloneNode(false);
        shell.appendChild(document.createTextNode(part.content));
        frag.appendChild(shell);
      }
    }
    return frag;
  }

  SK.injectTranslation = function injectTranslation(unit, translation, slots, sourceText) {
    if (!translation) return { applied: false, integrity: 'empty' };
    // v1.4.8: 統一在注入入口規範化字面 \n（反斜線+n，兩字元）→ 真正換行符（U+000A）。
    // v1.4.6 在 deserializeWithPlaceholders（有 slots 路徑）加了同樣的規範化，
    // 但 fragment no-slots / element no-slots 路徑完全繞過 deserializeWithPlaceholders，
    // 導致字面 \n 殘留可見 DOM 字元。在此入口統一處理，覆蓋所有後續路徑。
    if (translation.includes('\\n')) translation = translation.replace(/\\n/g, '\n');
    const live = resolveLiveUnit(unit, sourceText);
    if (!live) return { applied: false, integrity: 'stale-unit' };
    unit = live.unit;
    const finish = result => ({ ...result, recoveredLiveUnit: live.recovered });
    if (unit.kind === 'attribute') {
      return finish(injectAttributeTranslation(unit, translation));
    }
    if (unit.kind === 'fragment') {
      return finish(injectFragmentTranslation(unit, translation, slots, sourceText));
    }
    const el = unit.el;
    SK.snapshotOnce(el);
    const originalNodes = Array.from(el.childNodes).map(node => node.cloneNode(true));
    const originalMediaNodes = Array.from(el.querySelectorAll('img, picture, video, svg, canvas, audio'));

    if (slots && slots.length > 0) {
      const parsed = SK.deserializeWithPlaceholders(translation, slots);
      const { frag, ok } = parsed;
      if (ok) {
        replaceNodeInPlace(el, frag);
        recordElementTranslation(el, sourceText, originalNodes, originalMediaNodes);
        return finish({
          applied: true,
          integrity: parsed.complete ? 'complete' : 'partial',
          matchedSlots: parsed.matchedSlots,
          expectedSlots: parsed.expected,
        });
      }
      const cleaned = SK.stripStrayPlaceholderMarkers(translation);
      // v1.2.3: ok=false 時，嘗試從原始 DOM 找回 <a> 連結文字並重建連結結構
      const recovered = tryRecoverLinkSlots(el, cleaned, slots);
      if (recovered) {
        replaceNodeInPlace(el, recovered);
        recordElementTranslation(el, sourceText, originalNodes, originalMediaNodes);
        return finish({ applied: true, integrity: 'recovered-link' });
      }
      plainTextFallback(el, cleaned);
      recordElementTranslation(el, sourceText, originalNodes, originalMediaNodes);
      return finish({ applied: true, integrity: 'plain-text-fallback' });
    }

    replaceTextInPlace(el, translation);
    recordElementTranslation(el, sourceText, originalNodes, originalMediaNodes);
    return finish({ applied: true, integrity: 'complete' });
  };

  function injectFragmentTranslation(unit, translation, slots, sourceText) {
    if (!translation) return { applied: false, integrity: 'empty' };
    const { el, startNode, endNode } = unit;

    if (!startNode || startNode.parentNode !== el) return { applied: false, integrity: 'stale-fragment' };

    let newContent;
    if (slots && slots.length > 0) {
      const parsed = SK.deserializeWithPlaceholders(translation, slots);
      const { frag, ok } = parsed;
      if (ok) {
        newContent = frag;
        var integrity = parsed.complete ? 'complete' : 'partial';
      } else {
        const cleaned = SK.stripStrayPlaceholderMarkers(translation);
        newContent = document.createTextNode(cleaned);
        var integrity = 'plain-text-fallback';
      }
    } else {
      // v1.4.8: 無 slots 時也要把 \n 還原為 <br>（字面 \n 已在 injectTranslation 入口轉換完畢）
      if (translation.includes('\n')) {
        newContent = buildFragmentFromTextWithBr(translation);
      } else {
        newContent = document.createTextNode(translation);
      }
      var integrity = 'complete';
    }

    const anchor = endNode ? endNode.nextSibling : null;
    const toRemove = [];
    let cur = startNode;
    while (cur) {
      toRemove.push(cur);
      if (cur === endNode) break;
      cur = cur.nextSibling;
    }
    const originalNodes = toRemove.map(node => node.cloneNode(true));
    for (const n of toRemove) {
      if (n.parentNode === el) el.removeChild(n);
    }
    const insertedNodes = newContent.nodeType === Node.DOCUMENT_FRAGMENT_NODE
      ? Array.from(newContent.childNodes)
      : [newContent];
    el.insertBefore(newContent, anchor);
    const translatedTextNodes = [];
    for (const inserted of insertedNodes) {
      markTranslatedTextGeneration(inserted, sourceText, translatedTextNodes);
    }
    if (translatedTextNodes.length > 0) {
      const ownedNodes = collectOwnedNodes(insertedNodes);
      STATE.translatedFragmentRecords?.add({
        parent: el,
        insertedNodes,
        originalNodes,
        ownedNodes,
        ownedElementSnapshots: snapshotOwnedElements(ownedNodes),
        textNodes: translatedTextNodes,
        translatedTextValues: translatedTextNodes.map(node => node.nodeValue || ''),
        sourceText: sourceText || '',
        epoch: STATE.translationEpoch || 0,
      });
    }
    return { applied: true, integrity };
  }

  // 暴露 resolveWriteTarget / injectIntoTarget 供 Debug API testInject 使用
  SK._resolveWriteTarget = resolveWriteTarget;
  SK._injectIntoTarget = injectIntoTarget;
  SK._resolveLiveUnit = resolveLiveUnit;

})(window.__SK);
