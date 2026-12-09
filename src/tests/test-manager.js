// =====================================================================
//  TEST MANAGER — tests: inicio, puntaje, review (cosecha) y replay
// ---------------------------------------------------------------------
//  Flujo: Start → 1.er intento en blanco → Score <100 % → Review → pestaña "Correct Answer"
//  → cosechar cada pantalla → flechita atrás → reintento aplicando lo cosechado (replay).
//  DEPENDE DE: core/*, utils/*, exercises/index.js (PracticeSolver), core/dropdowns.js (DropdownNav)
//  EXPONE:     TestManager, scoreVisits
//  CON PINZAS: isScore(), isReview() y la entrada a Review están CONGELADAS.
// =====================================================================

// ===================================================================
//  TEST MANAGER — entrada a Review y Score 100 % congeladas
// ===================================================================
const scoreVisits = {};   // veces que se vio la pantalla de puntaje de cada test (tope de reintentos)

class TestManager {
  static isTestStart() { return !!qv('.btnStartTest'); }

  // NUEVO v21.7: ¿ED ya marca este test (o su lección) como terminado? Se mira el paso actual en el desplegable de
  // pasos (barra .progressBar__progress--done o texto "Completed/Terminado").
  static yaTerminado() {
    const it = qa('.learning__dropDownListW--steps .learning__dropDownList_item--current, .learning__dropDownListW--steps [class*="item--current"]')[0];
    if (!it) return false;
    return !!q('.progressBar__progress--done', it) || RE_ST_DONE.test(txt(it));
  }

  // NUEVA (de v17): ¿estamos contestando preguntas de un test?
  static inTest() { return RE_TEST_STEP.test(NavigationManager.stepLabel()) || !!qv('a.tasksBtnext.learning__submitTestLink'); }

  // NUEVA: ¿ya hay respuestas cosechadas de este test?
  static hasAnswers(key) {
    const a2 = StorageManager.getAns2()[key];
    if (StorageManager.getKnown().includes(key) || !!(a2 && Object.keys(a2).length)) return true;
    // NUEVO v21.22: lo cosechado con la clave vieja (sin unidad) también sirve, pero pasa por el candado del audio/foto
    const b = this.baseKey(key);
    return b !== key && Object.keys(StorageManager.getAns2()[b] || {}).length > 0;
  }

  // NUEVO v21.22 — clave sin la unidad del final (cosechas de antes de v21.22 y del banco viejo).
  static baseKey(key) { return String(key || '').replace(/\|\|U\d+$/, ''); }
  // NUEVO v21.22 — lo cosechado de este test: primero con la clave nueva (con unidad); si no hay nada, con la vieja.
  // Lo de la clave vieja puede ser de OTRA unidad (TOEIC Bridge): por eso se marca `vieja` y cada respuesta pasa por
  // el candado (mediaChoca): si su audio/foto no tiene nada que ver con el de la pregunta de ahora, no se usa.
  // Se mezclan pregunta por pregunta (lo nuevo manda): así una cosecha a medias de antes de v21.22 no se pierde.
  static ansDe(key) {
    const a2 = StorageManager.getAns2(), m = a2[key] || {}, b = this.baseKey(key);
    const v = (b !== key && a2[b]) || {};
    const vieja = Object.keys(v).some(i => !(i in m));
    return { todas: vieja ? Object.assign({}, v, m) : m, vieja };
  }
  // NUEVO v21.22 — ¿el audio/foto cosechado y el de ahora son de preguntas DISTINTAS? Los dos conocidos y ninguno
  // contiene al otro. (No basta "sin nada en común": en TOEIC Bridge varias preguntas comparten el audio de
  // instrucciones, p. ej. b2loayt102.mp3, y cambian la foto y el audio propios. Si uno contiene al otro es la misma
  // pregunta con algo que todavía no cargó.)
  static mediaChoca(a, b) {
    if (!a || !b) return false;
    const sa = new Set(String(a).split('|').filter(Boolean)), sb = new Set(String(b).split('|').filter(Boolean));
    if (!sa.size || !sb.size) return false;
    return ![...sa].every(x => sb.has(x)) && ![...sb].every(x => sa.has(x));
  }

  static findTab(re) {
    if (CFG.correctTabSelector && re === RE_TAB_CORRECT) {
      const ov = qv(CFG.correctTabSelector);
      if (ov) return ov;
    }
    const found = [];
    const skip = /^(SCRIPT|STYLE|NOSCRIPT|TEXTAREA)$/;
    const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    while (w.nextNode()) {
      const n = w.currentNode; const p = n.parentElement;
      if (!p || skip.test(p.tagName)) continue;
      const t = (n.nodeValue || '').replace(/\s+/g, ' ').trim();
      if (!t || t.length > 40 || !re.test(t)) continue;
      if (vis(p)) found.push(p);
    }
    qa('input[type="button"], input[type="submit"]').forEach(i => { if (vis(i) && re.test((i.value || '').trim())) found.push(i); });
    if (!found.length) return null;
    const rank = el => (el.closest('a, button, li, [role="tab"], [onclick], [class*="tab" i]') ? 0 : 1);
    return found.sort((a, b) => rank(a) - rank(b))[0];
  }

  static hasReviewTabs() { return !!this.findTab(RE_TAB_CORRECT); }

  static tabIsActive(el) {
    let n = el;
    for (let i = 0; n && n !== document.body && i < 3; i++, n = n.parentElement) {
      const a = k => (n.getAttribute ? n.getAttribute(k) : null);
      if (a('aria-selected') === 'true' || a('aria-pressed') === 'true' || a('aria-current') === 'true' || a('aria-current') === 'page') return true;
      const cn = typeof n.className === 'string' ? n.className : (a('class') || '');
      if (RE_ACTIVE.test(cn)) return true;
      if (n.tagName === 'INPUT' && n.checked) return true;
    }
    return false;
  }

  static reviewSig() {
    return qa('.prMCQ__qaInnerSet').map(s =>
      qa('.prMCQ__answers', s).map(a => (vis(a) ? 'v' : 'h') + a.className).join(',')
    ).join('|');
  }

  // ---------------------------------------------------------------
  // PARA QUÉ: asegura que la pestaña "Correct Answer" quede activa ANTES de leer.   [AJUSTADA]
  // ANTES: 1 solo clic sin comprobar nada → a veces el clic no "pegaba" y se cosechaba la
  //        vista "Your Answer" (o nada) → "a veces lo salta".
  // AHORA: hasta 3 estrategias de clic (click normal → secuencia pointer/mouse → ancestro clicable),
  //        comprobando tras cada una que cambió la vista o que la pestaña quedó activa.
  //        Atajos: si ya estaba activa o la pantalla no es MCQ (no se puede verificar) → 1 clic.
  //        Si tras 3 intentos no se confirma, avisa pero NO detiene el bot.
  // ---------------------------------------------------------------
  static async ensureCorrectAnswerTab() {
    let tab = await waitFor(() => this.findTab(RE_TAB_CORRECT), 5000, 250);
    if (!tab) throw new Error('ED_CORRECT_TAB_MISSING');

    const wasActive = this.tabIsActive(tab);
    const verifiable = qa('.prMCQ__qaInnerSet').length > 0;
    const sig0 = this.contentSig();   // NUEVO v20.5: contenido en la vista "Your Answer", para ver que cambie

    const strategies = [
      el => click(el),
      el => {
        const r = el.getBoundingClientRect(); const x = r.left + r.width / 2, y = r.top + r.height / 2;
        for (const t of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click']) {
          const Ev = (t.startsWith('pointer') && window.PointerEvent) ? window.PointerEvent : MouseEvent;
          try { el.dispatchEvent(new Ev(t, { bubbles: true, cancelable: true, composed: true, view: window, clientX: x, clientY: y, button: 0 })); } catch (e) {}
        }
      },
      el => { const a = el.closest('a, button, li, [role="tab"], [onclick]'); if (a && a !== el) click(a); }
    ];

    for (let i = 0; i < strategies.length; i++) {
      const before = this.reviewSig();
      strategies[i](tab);
      // AJUSTADA v20.2 — pantallas NO-MCQ (DnD, desplegables): antes era "1 clic + 600 ms" SIN comprobar,
      // y a veces se cosechaba "Tu respuesta" (vacía). Ahora espera a que el <li> de la pestaña quede
      // .active (confirmado en ED: <li class="active"><a>Respuesta correcta</a></li>) y a que se vean
      // las respuestas en los huecos. La rama MCQ de abajo NO cambió.
      if (!verifiable) {
        const act = await waitFor(() => { const t2 = this.findTab(RE_TAB_CORRECT); return !!(t2 && this.tabIsActive(t2)); }, 2000, 200);
        if (!act && i < strategies.length - 1) { tab = this.findTab(RE_TAB_CORRECT) || tab; continue; }
        // AJUSTADA v20.5: también espera que el contenido CAMBIE (en un 2.º review "Your Answer" ya trae palabras)
        await waitFor(() => this.answersShown() && (wasActive || this.contentSig() !== sig0), 2500, 250);
        await sleep(CFG.harvestPause);
        return tab;
      }
      if (wasActive) { await sleep(600); return tab; }
      const ok = await waitFor(() => {
        if (this.reviewSig() !== before) return true;
        const t2 = this.findTab(RE_TAB_CORRECT);
        return !!(t2 && this.tabIsActive(t2));
      }, 1500, 200);
      if (ok) return tab;
      tab = this.findTab(RE_TAB_CORRECT) || tab;
    }
    warn('No pude confirmar que la pestaña "Correct Answer" quedó activa; sigo con lo que se ve.');
    return tab;
  }

  // NUEVA v20.2: ¿ya se ven respuestas en pantalla? (huecos DnD con fichas, desplegables o droptargets con texto)
  static answersShown() {
    // AJUSTADA v20.4: ED marca la vista "Tu respuesta" con .checkAnswerMode y la vista
    // "Respuesta correcta" con .seeAnswerMode (confirmado en dumps de TextToPic, cloze y secuencia).
    if (qv('.checkAnswerMode')) return false;
    if (qv('.seeAnswerMode')) return true;
    const m = testDndModel();
    if (m && m.dests.some(d => qa('.dnditem', d).length)) return true;
    if (qav('.DDLOptions__selected').some(e => txt(e))) return true;
    if (qav('.droptarget').some(e => txt(e))) return true;
    if (PracticeSolver.readLegacyDDL().some(Boolean)) return true;   // NUEVO v20.7
    if (PracticeSolver.readLegacyMCQ().length) return true;           // NUEVO v20.7
    return false;
  }

  // NUEVA v20.5: "foto" de lo que hay en huecos, desplegables y droptargets (para saber si la vista cambió)
  static contentSig() {
    return JSON.stringify([
      qav('.dndZone').map(z => qa('.dnditem', z).map(txt).join('|')),
      qav('.DDLOptions__selected').map(txt),
      qav('.droptarget').map(t => PracticeSolver.dropValue(t)),
      PracticeSolver.readLegacyDDL(), PracticeSolver.readLegacyMCQ()   // NUEVO v20.7
    ]);
  }

  // NUEVA v20.5: lee los huecos del DnD viejo (span.droptarget) en "Correct Answer"
  static readDropTargets() { return PracticeSolver.dropTargets().map(t => PracticeSolver.dropValue(t)); }

  // ESTAS DOS NO SE TOCAN: entrada a Score y a Review (congeladas)
  static isScore() {
    if (this.isTestStart()) return false;
    if (this.hasReviewTabs()) return false;
    if (qv('.TestResults') || qv('.testFeedback')) return true;
    const main = qv('.learning__container') || document.body;
    return RE_SCORE.test(txt(main).slice(0, 3000));
  }

  static isReview() {
    if (this.isTestStart()) return false;
    if (this.isScore()) return false;
    return this.hasReviewTabs();
  }

  static scorePct() {
    const el = qv('.TestResults') || qv('.testFeedback') || qv('.learning__container') || document.body;
    const m = txt(el).match(/(\d{1,3})\s*%/);
    return m ? +m[1] : null;
  }

  static correctLabels(set) {
    const pick = onlyVisible => qa('.prMCQ__answers', set).filter(a =>
      !a.classList.contains('hide') &&
      (!onlyVisible || vis(a)) &&
      !/incorrect|wrong/i.test(a.className) &&
      (a.classList.contains('prMCQ__answers--correct') || q('.correct', a))
    );
    let corr = pick(true);
    if (!corr.length) corr = pick(false);
    return [...new Set(corr.map(a => txt(q('label.prMCQ__answerLabel, .multiTextInline, label', a))).filter(Boolean))];
  }

  // NUEVA (de v17): lee los desplegables de la pantalla de review (con "Correct Answer" activo)
  static readFitb() { return qav('.DDLOptions__selected').map(txt); }

  // NUEVA (de v17, mejorada): lee dónde quedó cada elemento DnD en el review.
  // Guarda TODOS los elementos de cada zona (`texts`) y el primero (`text`, compatibilidad con v17).
  // AJUSTADA v20.3: usa testDndModel(); en la clasificación (columnas con encabezado) toma las columnas
  // como huecos aunque tengan 2+ fichas. Para el resto de pantallas hace exactamente lo de antes.
  static readDnd() {
    const m = testDndModel();
    if (!m) return [];
    const zones = qav('.dndZone');
    const dests = (qav('.dndBank').length || m.byHeader) ? m.dests : zones.filter(z => !(qa('.dnditem', z).length >= 2 && zones.length > 2));
    return dests.map(z => { const texts = qa('.dnditem', z).map(txt).filter(Boolean); return { label: zoneLabel(z), texts, text: texts[0] || '' }; });
  }

  // ---------------------------------------------------------------
  // PARA QUÉ: cosecha la pantalla de review actual y pasa a la siguiente.        [AJUSTADA]
  // MCQ: igual que v19.6. NUEVO: también FITB y DnD (se guardan en ed:testAns:v2[key][idx]).
  // NUEVO: al salir de la última pantalla del review, usa la flechita atrás (backToTest).
  // ---------------------------------------------------------------
  static async harvestReview(key) {
    log('📖 [Review Cosecha] Extrayendo respuestas correctas:', key);
    await this.ensureCorrectAnswerTab();
    const ans = StorageManager.getAns();
    const ans2 = StorageManager.getAns2();
    ans2[key] = ans2[key] || {};
    const c = NavigationManager.counter(); const idx = c ? c.i : 1;
    const items = qa('.prMCQ__qaInnerSet').map(s => ({ q: mcqQuestionText(s), a: this.correctLabels(s) }));
    const fitb = this.readFitb();
    const dnd = this.readDnd();
    let saved = 0;
    const entry = {};
    if (items.length) {
      entry.mcq = items;
      // NUEVO v21.20: la huella del audio/foto de la pregunta (preguntas sin texto propio: "Listen" + A/B/C)
      const media = mediaSig(); if (media) entry.media = media;
      // AJUSTADA v21.20 — el mapa global por TEXTO de pregunta (ed:answers:v1) ya no guarda textos AMBIGUOS: si en este
      // test la misma pregunta ("Listen") tiene respuestas distintas en otra pantalla, guardar una sola pisaba las demás
      // (TOEIC 2 · U2 L4: quedaba "Listen" → B y el replay ponía B en las 5 → 40 %). La respuesta por pantalla sí se guarda.
      // AJUSTADA v21.22: también lo cosechado con la clave vieja (sin unidad) cuenta para ver si el texto es ambiguo
      const otras = [...Object.entries(this.ansDe(key).todas).filter(([i]) => +i !== idx).flatMap(([, e]) => (e && e.mcq) || [])];
      for (const m of items) {
        if (!(m.q && m.a.length)) continue;
        saved++;
        const mismas = [...otras, ...items.filter(x => x !== m)].filter(x => x && x.a && x.a.length && norm(x.q) === norm(m.q));
        if (mismas.some(x => JSON.stringify(x.a) !== JSON.stringify(m.a))) { delete ans[m.q]; continue; }
        ans[m.q] = m.a.length === 1 ? m.a[0] : m.a;
      }
    }
    if (fitb.some(Boolean)) { entry.fitb = fitb; saved += fitb.filter(Boolean).length; }
    if (dnd.some(d => d.texts.length)) { entry.dnd = dnd; saved += dnd.filter(d => d.texts.length).length; }
    // NUEVO v20.4: en "ordenar" se guarda el ORDEN correcto (texto de cada hueco, de arriba a abajo)
    // NUEVO v20.7: desplegables viejos y MCQ viejo (lessonMultipleAnswer)  ⚠ sin confirmar en ED real
    if (PracticeSolver.isLegacyDDL()) { const l = PracticeSolver.readLegacyDDL(); if (l.some(Boolean)) { entry.lddl = l; saved += l.filter(Boolean).length; } }
    if (PracticeSolver.isLegacyMCQ()) { const l = PracticeSolver.readLegacyMCQ(); if (l.length) { entry.lmcq = l; saved += l.length; } }
    // NUEVO v20.5: DnD viejo (span.droptarget)
    if (PracticeSolver.isDropTargetScreen() || qv('.droptarget')) { const drop = this.readDropTargets(); if (drop.some(Boolean)) { entry.drop = drop; saved += drop.filter(Boolean).length; } }
    if (PracticeSolver.isSequenceScreen()) { const seq = PracticeSolver.seqOrder(); if (seq.length && seq.every(Boolean)) { entry.seq = seq; saved++; } }
    if (Object.keys(entry).length) {
      ans2[key][idx] = entry;
      try {
        localStorage.setItem(K_ANS, JSON.stringify(ans));
        localStorage.setItem(K_ANS2, JSON.stringify(ans2));
      } catch (e) {}
    }
    if (saved) StorageManager.addKnown(key);
    else Reporter.capture('cosecha_vacia', { idx });   // NUEVO v20.8
    const sig0 = NavigationManager.screenSig();
    await NavigationManager.goNext();
    await sleep(1500);

    // ¿Terminó el review? (ya no hay pestañas tras esperar un poco y el contador estaba en la última)
    const stillReview = await waitFor(() => this.hasReviewTabs(), 2500, 300);
    const looksLast = !c || c.i >= c.n;
    // NUEVO v21.16 — Roy y Mateo (U14 L5 "Be: Tag Questions", la ÚLTIMA lección): en la última pregunta del review, Next
    // no lleva a ningún lado → el bot cosechaba la 5/5 seis veces (~40 s) hasta el atasco. Si Next no cambió nada en la
    // última pregunta, el review terminó igual → volver al test.
    const atorado = stillReview && looksLast && NavigationManager.screenSig() === sig0;
    if (atorado) log('📖 Última pregunta del review y Next no avanza → el review terminó, vuelvo al test');
    if ((!stillReview || atorado) && looksLast && CFG.retakeAfterReview) await this.reopenAfterReview(key);   // AJUSTADA v20.1
    return { harvested: true, idx, saved };
  }

  // ---------------------------------------------------------------
  // PARA QUÉ: terminado el review, VOLVER AL TEST para hacer el replay.            [NUEVA v20.1]
  // Lo llaman harvestReview() (última pantalla) y la guardia de MainEngine.step()
  // (cuando el review termina y ED ya saltó a la siguiente lección).
  // Prueba en orden y VERIFICA cada intento (¿estoy en la lección y el step del test?):
  //   1) la flechita "<" de abajo a la derecha (como lo haces a mano)  — selectores SIN confirmar
  //   2) los desplegables de lección/step (reopenTest, RECUPERADO de v17)
  //   3) la flechita de la cabecera (backToTest, la de v19.7)
  // Si cae en la pantalla de puntaje, pulsa Retake. Si nada funciona, avisa y devuelve false.
  // ---------------------------------------------------------------
  static async reopenAfterReview(key) {
    const [lessonLbl, stepLbl] = String(key || '').split('||');
    const run = Object.assign({ key, lesson: lessonLbl, step: stepLbl }, StorageManager.getRun() || {}, { key, phase: 'replay' });
    StorageManager.setRun(run);
    const enElTest = () => lessonNum(NavigationManager.lessonLabel()) === lessonNum(lessonLbl) && stepNum(NavigationManager.stepLabel()) === stepNum(stepLbl);
    const intentos = [
      ['flechita <', () => this.prevArrow()],
      ['desplegables', () => this.reopenTest(lessonLbl, stepLbl)],
      ['flechita cabecera', () => this.backToTest()]
    ];
    for (const [nombre, fn] of intentos) {
      if (enElTest()) break;
      let ok = false;
      try { ok = await fn(); } catch (e) { warn('reopen', nombre, e.message); }
      if (ok) await waitFor(() => enElTest(), 6000, 300);
      log(enElTest() ? `↩️ De vuelta en el test (${nombre}).` : `↩️ ${nombre}: no me llevó al test.`);
    }
    if (!enElTest()) { warn('No pude volver al test', key, '→ ábrelo a mano y __ed.auto() hará el replay.'); return false; }
    await this.retakeIfScore();
    return true;
  }

  // PARA QUÉ: pulsa la flechita "<" de la barra de abajo (al lado de "5 / 10").    [NUEVA v20.1]
  // Los selectores son una SUPOSICIÓN por analogía con el Next (a.tasksBtnext.learning__nextItemLink).
  static async prevArrow() {
    const nx = q('a.tasksBtnext') || q('.learning__nextItemLink');
    const bar = nx ? (nx.parentElement?.closest('[class*="tasksBtn" i], [class*="footer" i], [class*="bottom" i]') || nx.parentElement?.parentElement) : null;
    const prev = qv('a.tasksBtprev') || qv('a[class*="prevItemLink" i]') || qv('a[class*="tasksBtprev" i]') ||
      (bar ? qa('a, button', bar).filter(vis).find(e => /prev|back/i.test(e.className || '')) : null);
    if (!prev) return false;
    log('↩️ Pulsando la flechita "<"');
    click(prev); await sleep(2500); await NavigationManager.handleModals();
    return true;
  }

  // PARA QUÉ: reabre el test con los desplegables (lección → step).               [RECUPERADA de v17]
  static async reopenTest(lessonLbl, stepLbl) {
    const ln = lessonNum(lessonLbl);
    if (ln && lessonNum(NavigationManager.lessonLabel()) !== ln) { if (!(await DropdownNav.gotoLesson(ln))) return false; }
    if (stepNum(NavigationManager.stepLabel()) !== stepNum(stepLbl)) { if (!(await DropdownNav.gotoStep(stepLbl))) return false; }
    return true;
  }

  // PARA QUÉ: si al volver aparece el puntaje viejo, pulsa Retake.                 [RECUPERADA de v17]
  static async retakeIfScore() {
    await waitFor(() => this.isTestStart() || this.isScore() || this.inTest(), 6000, 300);
    if (this.isTestStart() || !this.isScore()) return false;
    const re = qa('a, button, input[type=button]').filter(vis).find(b => RE_RETAKE.test(txt(b) || b.value || ''));
    if (!re) { warn('Estoy en el puntaje del test pero no veo botón Retake.'); return false; }
    log('🔁 Retake'); click(re); await sleep(2500);
    return true;
  }

  // ---------------------------------------------------------------
  // PARA QUÉ: tras la revisión, pulsa la flechita "atrás" para reabrir el test.  [NUEVA]
  // Solo usa selectores específicos (no busca textos genéricos) para no salir de la lección
  // por error. Si no la encuentra, avisa y deja todo como estaba (no rompe nada).
  // ---------------------------------------------------------------
  static async backToTest() {
    const back = qv('a.learning__headerBack') || qv('.learning__headerBack') ||
      qv('a[class*="headerBack" i]') || qv('a[class*="learning__back" i]') ||
      qv('a[title="Back" i], a[aria-label="Back" i], button[title="Back" i], button[aria-label="Back" i]');
    if (!back) { warn('Review terminado, pero no encontré la flechita atrás. Abre el test a mano y __ed.auto() hará el replay.'); return false; }
    log('↩️ Review terminado → flechita atrás para reabrir el test');
    click(back);
    await sleep(2500);
    await NavigationManager.handleModals();
    const run = StorageManager.getRun();
    if (run) { run.phase = 'replay'; StorageManager.setRun(run); }
    return true;
  }

  // ---------------------------------------------------------------
  // PARA QUÉ: en el REINTENTO de un test aplica lo cosechado en la pregunta actual.  [NUEVA]
  // Si todavía no hay nada cosechado devuelve null → el flujo es el de siempre (v19.6).
  // Usa SIEMPRE la clave del test actual (lección||step), nunca un `run` viejo, para no
  // aplicar respuestas de otro test.
  // ---------------------------------------------------------------
  static async replayQuestion() {
    const key = NavigationManager.testKey();
    if (!this.hasAnswers(key)) {
      const run = StorageManager.getRun();
      if (run && run.key && run.key !== key) warn('Hay un run con otra clave:', run.key, '≠', key, '(no se aplica replay)');
      return null;
    }
    // NUEVO v21.6 (reporte "replay_sin_accion", Soap Opera · Prueba): a veces se intentaba responder antes de que la
    // pregunta terminara de dibujarse → esperar hasta 4 s a que aparezca algún ejercicio conocido.
    await waitFor(() => qv('label.prMCQ__answerLabel') || qv('.DDLOptions__selected') || PracticeSolver.isDragAndDrop() || PracticeSolver.isDropTargetScreen() ||
      PracticeSolver.isSequenceScreen() || PracticeSolver.isLegacyDDL() || PracticeSolver.isLegacyMCQ(), 4000, 250);
    const c = NavigationManager.counter();
    const idx = c ? c.i : 1;
    // AJUSTADA v21.22: ansDe() (clave con unidad; si no hay, la vieja) + candado: lo de esta pantalla no se usa si su
    // audio/foto es de otra pregunta (otra unidad del TOEIC Bridge). La pregunta igual se contesta (no queda en blanco)
    // y el review vuelve a cosechar lo bueno con la clave nueva.
    const { todas: todasTest, vieja } = this.ansDe(key);
    let scr = todasTest[idx] || {};
    const out = { did: 'test_replay', idx: c && c.s };
    if (scr.media && vieja && !mediaSig()) await waitFor(() => mediaSig(), 3000, 250);
    if (scr.media && this.mediaChoca(scr.media, mediaSig())) { log('🔒 Lo cosechado de la pregunta', idx, 'es de otro audio/foto (otra unidad): no se usa'); out.candado = true; scr = {}; }
    if (qv('label.prMCQ__answerLabel')) {
      // AJUSTADA v21.20: se pasa TODO lo cosechado del test + la huella del audio de esta pregunta (ver MCQSolver.respuestaDelTest).
      // Si lo cosechado trae audio, se espera un momento a que cargue el de ESTA pregunta (al pasar de pregunta el
      // reproductor tarda en cambiar): primero el que se cosechó en esta pantalla; si no llega, cualquiera.
      const todas = todasTest;
      if (Object.values(todas).some(e => e && e.media)) {
        const esperado = scr.media || null;
        if (!(esperado && await waitFor(() => mediaSig() === esperado, 3000, 250))) await waitFor(() => mediaSig(), 1500, 250);
      }
      out.mcq = await PracticeSolver.solveMCQ(scr.mcq || null, { todas, idx, media: mediaSig() });
    }
    if (qv('.DDLOptions__selected')) out.fitb = await PracticeSolver.solveFITB(scr.fitb && scr.fitb.length ? scr.fitb : null);
    // NUEVO v20.4: "ordenar" no es banco→huecos; se reordena con placeSequence(scr.seq).
    // OJO: NO se usa `scr.dnd` de cosechas viejas en ordenar: hasta v20.3 se cosechaba la vista
    // "Tu respuesta" (orden equivocado). Sin `seq` se deja como está → el review vuelve a cosechar bien.
    // NUEVO v20.7: desplegables viejos y MCQ viejo
    if (PracticeSolver.isLegacyDDL() && scr.lddl && scr.lddl.some(Boolean)) out.lddl = await PracticeSolver.solveLegacyDDL(scr.lddl);
    if (PracticeSolver.isLegacyMCQ() && scr.lmcq && scr.lmcq.length) out.lmcq = await PracticeSolver.solveLegacyMCQ(scr.lmcq);
    // NUEVO v20.5: DnD viejo (span.droptarget) — antes ninguna rama lo veía y quedaba vacío
    if (PracticeSolver.isDropTargetScreen()) { if (scr.drop && scr.drop.some(Boolean)) out.drop = await PracticeSolver.placeDropTargets(scr.drop); }
    else if (PracticeSolver.isSequenceScreen()) { if (scr.seq && scr.seq.length) out.seq = await PracticeSolver.placeSequence(scr.seq); }
    else if (PracticeSolver.isDragAndDrop()) out.dnd = await PracticeSolver.solveDragAndDrop(false, scr.dnd && scr.dnd.length ? scr.dnd : null);
    // NUEVO v20.8: anotar en el reporte lo que no salió completo (o una pregunta que el bot no sabe contestar)
    const incompleto = (out.drop && out.drop.ok < out.drop.total) || (out.seq && !out.seq.ok) || (out.lddl && out.lddl.ok < out.lddl.total) ||
      (out.dnd && out.dnd.total != null && out.dnd.ok < out.dnd.total);   // AJUSTADA v21.16: + DnD verificado
    const nada = !['mcq', 'fitb', 'dnd', 'drop', 'seq', 'lddl', 'lmcq'].some(k => out[k]);
    if (incompleto) Reporter.capture('replay_incompleto', { out, cosechado: scr });   // AJUSTADA v20.9: + lo que se guardó
    else if (nada) Reporter.capture('replay_sin_accion', { cosechado: Object.keys(scr) });
    await sleep(500);
    await NavigationManager.goNext();
    return out;
  }

  // ---------------------------------------------------------------
  // TEST EXPRÉS (1.er intento, sin respuestas todavía)              [NUEVA v20.7]
  // PARA QUÉ: llegar al Submit lo antes posible. 1) Si el Submit ya está, se pulsa.
  // 2) Si no, se salta con los numeritos de tareas a la ÚLTIMA pregunta. 3) Si eso no
  // funciona, Next normal (sin resolver nada). El popup "no respondiste todo" se acepta solo.
  // ---------------------------------------------------------------
  static submitBtn() { return qv('a.tasksBtnext.learning__submitTestLink') || qv('.learning__submitTest a') || qv('.learning__submitTest'); }

  static async expressSubmit() {
    let salto = false;
    if (!this.submitBtn()) {
      const ts = NavigationManager.tasks(), last = ts[ts.length - 1], cur = NavigationManager.curTask();
      if (last && (!cur || cur.n !== last.n)) {
        log('⚡ Test exprés: salto a la última pregunta (' + last.n + ')');
        salto = await DropdownNav.gotoTask(last.n);
      }
    }
    const sub = !!this.submitBtn();
    if (sub) log('⚡ Test exprés: Submit');
    await NavigationManager.goNext();
    return { did: 'test_express', salto, submit: sub };
  }

  // NUEVA: tope de reintentos. Cuenta las veces que se ve la pantalla de puntaje < 100 %.
  // AJUSTADA v21.7: el conteo se guarda en localStorage (antes en memoria → la recarga periódica lo reiniciaba)
  static tooManyRetries(key) {
    let m = {}; try { m = JSON.parse(localStorage.getItem('ed:scoreVisits:v1') || '{}'); } catch (e) {}
    m[key] = Math.max(m[key] || 0, scoreVisits[key] || 0) + 1; scoreVisits[key] = m[key];
    try { localStorage.setItem('ed:scoreVisits:v1', JSON.stringify(m)); } catch (e) {}
    return m[key] > CFG.maxTestAttempts;
  }
}
