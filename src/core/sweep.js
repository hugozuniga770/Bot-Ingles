// =====================================================================
//  BARRIDO DE TESTS — busca tests con nota < 100, lección por lección y unidad por unidad
// ---------------------------------------------------------------------
//  NUEVO v20.8.  __ed.barrer()  → empieza desde donde estés (una lección o el Home).
//                __ed.barrerStop() → lo desactiva.   __ed.barrerEstado() → qué lleva hecho.
//  Dentro de una unidad (usa los desplegables de arriba, ya probados):
//    1) en cada lección entra a su step de test (Test / Prueba / Repasemos / Review)
//    2) si el test está en 100 → lección lista → siguiente lección
//       si es < 100 o nunca se hizo → el flujo normal del bot lo rehace (exprés → review → reintento)
//       si tras los reintentos no llega a 100 → lo anota en el reporte y SIGUE (no se detiene)
//    3) sin más lecciones → unidad lista → va al Home (casita)
//  En el Home: entra a la siguiente unidad desbloqueada (por número) con scroll hasta ella.
//  ⚠ Pasar del Home a una unidad CAMBIA DE PÁGINA: para que el bot siga solo hace falta el
//    cargador de Tampermonkey (tools/cargador.user.js). Sin él, vuelve a cargar el bot y
//    escribe __ed.auto() en cada página nueva (el barrido recuerda por dónde iba).
//  ⚠ SIN CONFIRMAR: qué pantalla aparece al pulsar una unidad en el Home (si es intermedia,
//    el bot la anota en el reporte e intenta abrir la 1.ª lección).
//  DEPENDE DE: core/dropdowns.js, core/navigation.js, tests/test-manager.js, utils/reporter.js
//  EXPONE:     TestSweep
// =====================================================================

const K_SWEEP = 'ed:sweep:v1';

class TestSweep {
  static get() { try { return JSON.parse(localStorage.getItem(K_SWEEP) || 'null'); } catch (e) { return null; } }
  static set(s) { if (s) localStorage.setItem(K_SWEEP, JSON.stringify(s)); else localStorage.removeItem(K_SWEEP); }
  static active() { const s = this.get(); return !!(s && s.active); }
  static explorando() { const s = this.get(); return !!(s && s.active && s.explorar); }   // NUEVO v21.16 (core/catalogo.js)
  static enRepaso() { const s = this.get(); return !!(s && s.active && s.repaso); }        // NUEVO v21.16 (idea 12)

  static start() {
    this.set({ active: true, phase: 'lesson', lessonsDone: [], unitsDone: [], resultados: [], homeUrl: null, inicio: new Date().toISOString() });
    log('🧭 Barrido de tests ACTIVADO. Busca tests < 100 lección por lección. (__ed.barrerStop() para quitarlo)');
  }
  static stop() { const s = this.get(); if (s) { s.active = false; this.set(s); } log('🧭 Barrido desactivado.'); }

  static unitNum() {
    const t = txt(q('.learning__dropDownList_unitName')) || txt(q('.learning__dropDownList_CourseUnitInfo'));
    return +((t.match(/Unit\s*(\d+)/i) || t.match(/(\d+)/) || [])[1] || 0);
  }
  static lessonKey() { return 'U' + this.unitNum() + '||' + NavigationManager.lessonLabel(); }

  static markLesson(pct, nota = '') {
    const s = this.get(); if (!s) return;
    const k = this.lessonKey();
    if (!s.lessonsDone.includes(k)) s.lessonsDone.push(k);
    const ul = this.unitNum() + '|' + (+lessonNum(NavigationManager.lessonLabel()) || 0);   // NUEVO v21.8
    s.objHechos = s.objHechos || []; if (!s.objHechos.includes(ul)) s.objHechos.push(ul);
    // NUEVO v21.22: un test RENDIDO (<100 tras reintentos) se marca para TODA la corrida (Corrida, no se resetea entre
    // vueltas). Antes My Progress lo seguía viendo <100 y el bot volvía a la Unidad 1 y rehacía todo el curso sin fin
    // (TOEIC Bridge: quizzes de audio que no llegan a 100). Así cada test se intenta como mucho una vez por corrida.
    if (pct != null && pct < 100) Corrida.fallo('test100|' + ul);
    s.resultados.push({ unidad: this.unitNum(), leccion: NavigationManager.lessonLabel(), pct, nota });
    this.set(s);
    Tablero.test(pct);   // NUEVO v21.13
  }
  static lessonDone() { const s = this.get(); return !!(s && s.lessonsDone.includes(this.lessonKey())); }
  // NUEVO v21.9: ¿en ESTA corrida (barrido/completar) ya me rendí con el test de esta lección (< 100 tras reintentos)?
  static rendido() {
    const s = this.get(); if (!s || !s.active) return false;
    const u = this.unitNum(), l = NavigationManager.lessonLabel();
    return (s.resultados || []).some(r => r.unidad === u && r.leccion === l && /sin 100/.test(r.nota || ''));
  }

  // Lo llama MainEngine.step() al principio, dentro del área de lecciones. null = sigue el flujo normal.
  static async lessonStep() {
    const s = this.get(); if (!s || !s.active) return null;
    // NUEVO v21.11: Unit Test en curso (buscarlo en el desplegable o dejar correr el test)
    if (s.ut && s.ut.actual) { const r = await UnitTests.enLeccion(s); if (r !== undefined) return r; }
    if (s.mode === 'completar') return await this.completarStep(s);   // NUEVO v21.3
    if (s.mapaHecho && Array.isArray(s.objetivos)) return await this.objetivosStep(s);   // NUEVO v21.8: con mapa
    if (s.phase === 'entering_unit' || s.phase === 'home') {
      s.phase = 'lesson'; this.set(s);
      log('🧭 Barrido: unidad', this.unitNum(), '→ empiezo por la lección 1');
      if (lessonNum(NavigationManager.lessonLabel()) !== '1' && await DropdownNav.gotoLesson(1)) return { did: 'sweep_lesson1' };
    }
    const enTest = RE_TEST_STEP.test(NavigationManager.stepLabel()) || TestManager.isTestStart() || TestManager.isScore() || TestManager.isReview() || TestManager.inTest();
    const run = StorageManager.getRun();
    if (enTest || (run && (run.phase === 'review' || run.phase === 'replay'))) {
      if (!(TestManager.isScore() && this.lessonDone())) return null;   // test en curso → flujo normal
    }
    if (!this.lessonDone()) {
      log('🧭 Barrido: voy al test de', NavigationManager.lessonLabel());
      if (await DropdownNav.gotoStep(RE_TEST_ITEM)) return { did: 'sweep_goto_test' };
      this.markLesson(null, 'sin step de test');
    }
    return await this.nextLesson();
  }

  // NUEVO v21.8 — barrido con MAPA: solo los tests que My Progress muestra < 100, yendo directo a cada uno
  static pendientesObj(s) { return (s.objetivos || []).filter(o => !(s.objHechos || []).includes(o.unidad + '|' + o.leccion)); }
  static async objetivosStep(s) {
    if (s.phase !== 'lesson') { s.phase = 'lesson'; this.set(s); }
    const u = this.unitNum(), ln = +lessonNum(NavigationManager.lessonLabel()) || 0;
    const pend = this.pendientesObj(s);
    if (pend.some(o => o.unidad === u && o.leccion === ln)) {
      const enTest = RE_TEST_STEP.test(NavigationManager.stepLabel()) || TestManager.isTestStart() || TestManager.isScore() || TestManager.isReview() || TestManager.inTest();
      const run = StorageManager.getRun();
      if (enTest || (run && (run.phase === 'review' || run.phase === 'replay'))) { if (!(TestManager.isScore() && this.lessonDone())) return null; }
      if (!this.lessonDone()) {
        log('🎯 Test < 100 según My Progress →', NavigationManager.lessonLabel());
        if (await DropdownNav.gotoStep(RE_TEST_ITEM)) return { did: 'sweep_goto_test' };
        this.markLesson(null, 'sin step de test');
      }
    }
    const resto = this.pendientesObj(this.get());
    const otra = resto.find(o => o.unidad === u);
    if (otra) { log('🎯 Siguiente test < 100 en esta unidad → lección', otra.leccion); await DropdownNav.gotoLesson(otra.leccion); return { did: 'sweep_next_lesson', leccion: otra.leccion }; }
    log(resto.length ? '🎯 Quedan tests < 100 en otras unidades → Home' : '🏁 Ya no quedan tests < 100 → Home');
    return await this.irHome();
  }

  static async nextLesson() {
    const cur = +lessonNum(NavigationManager.lessonLabel()) || 0;
    const sig = DropdownNav.items('lessons').map(x => +((x.t.match(/^(\d+)\s*\./) || [])[1] || 0)).filter(n => n > cur).sort((a, b) => a - b)[0];
    if (sig) { log('🧭 Barrido: siguiente lección →', sig); await DropdownNav.gotoLesson(sig); return { did: 'sweep_next_lesson', leccion: sig }; }
    const s = this.get();
    if (!s.unitsDone.includes(this.unitNum())) s.unitsDone.push(this.unitNum());
    this.set(s);
    log('🏁 Barrido: unidad', this.unitNum(), 'terminada → voy al Home');
    await this.irHome();
    return { did: 'sweep_unit_done' };
  }

  // ===================== HOME (dumps del 31/10) =====================
  // Tarjetas .home__unitW--notLocked (número .home__detailsNumber, título .home__detailsTitle; las hechas
  // muestran "Completed!"). Al PULSAR una tarjeta NO se entra: se despliega su lista de lecciones
  // (.home__courseListItem > .home__courseListItemLink / Number / Name / Progress). Se entra con la lección.
  // Widgets: .home__studentWidgetCompletion ("25% Course Completion") y .home__studentWidgetTestScores ("95%").
  static leerWidgets() {
    const num = sel => { const m = txt(q(sel)).match(/(\d{1,3})\s*%/); return m ? +m[1] : null; };
    return { completion: num('.home__studentWidgetCompletion'), avg: num('.home__studentWidgetTestScores'), curso: this.curso() };
  }
  // NUEVO v21.12 — Roy (02/11): Hugo vio en el Home "UPB Beginners 1" (51 %) y creyó que se había borrado todo; el bot
  // trabajó en "UPB Beginners 2" (97 %). El Home tiene un carrusel con los cursos (flechas ‹ ›). Ahora el bot anota
  // en qué curso trabaja (registro y resumen).
  static curso() {
    const c = txt(q('.learning__dropDownList_courseName'));
    if (c) return c;
    const t = qa('[class*="BSslide"] h1, [class*="BSslide"] h2, [class*="arousel"] h1, [class*="arousel"] h2, h1, h2').filter(vis).map(e => txt(e))
      .find(x => x && x.length < 60 && /UPB|Beginners|Basic|Intermediate|Advanced|Elementary|Pre-?Intermediate|Level/i.test(x));
    return t || null;
  }
  static unidades() {
    return qa('.home__unitW--notLocked').map(u => ({ el: u, n: +((txt(q('.home__detailsNumber', u)).match(/\d+/) || [0])[0]),
      t: txt(q('.home__detailsTitle', u)), completa: /completed|completad|terminad/i.test(txt(u)) }));   // AJUSTADA v21.6: ED en español dice "¡Terminado!"
  }
  // Progreso de una lección en la lista (si ED lo pone como ancho de una barra); null si no se puede leer
  static progresoLeccion(it) {
    const p = q('.home__courseListItemProgress', it); if (!p) return null;
    const b = [p, ...qa('*', p)].find(e => /width\s*:\s*\d/.test(e.getAttribute('style') || ''));
    const m = b && (b.getAttribute('style') || '').match(/width\s*:\s*([\d.]+)%/);
    return m ? +m[1] : null;
  }
  // Abre la unidad (despliega su lista) y entra a la 1.ª lección no completa (o la 1.ª). false si no pudo.
  static async abrirUnidad(u, preferida = null) {   // AJUSTADA v21.8: preferida = n.º de lección (del mapa)
    try { u.el.scrollIntoView({ block: 'center' }); } catch (e) {}
    await sleep(700);
    const caja = () => u.el.closest('.home__unitW') || u.el;
    let lista = qav('.home__courseListItem', caja());
    // AJUSTADA v21.6 (corrida en la nube del 31/10: "home_no_abre_lista_de_lecciones"): la lista aparece al PASAR
    // EL MOUSE por la tarjeta (sale la franja "Lecciones"), no con un clic. Se prueba: pasar por encima → clic en
    // la franja "Lecciones"/"Lessons" → clic en la tarjeta. Cada intento se comprueba.
    const hay = () => qav('.home__courseListItem', caja()).length > 0 || qav('.home__courseListItem').length > 0;
    const encima = el => { const r = el.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 3;
      for (const t of ['pointerover', 'pointerenter', 'mouseover', 'mouseenter', 'mousemove']) { try { el.dispatchEvent(new MouseEvent(t, { bubbles: !/enter/.test(t), clientX: x, clientY: y, view: window })); } catch (e) {} } };
    if (!hay()) {
      for (const el of [u.el, q('.home__unitIW', u.el), q('.home__unit', u.el)].filter(Boolean)) encima(el);
      await waitFor(hay, 1500, 150);
    }
    if (!hay()) {
      const franja = qa('*', caja().parentElement || caja()).filter(e => vis(e) && /^(lecciones|lessons)$/i.test(txt(e)) && !e.children.length)[0];
      if (franja) await press(franja, hay, 1500);
    }
    if (!hay()) await press(q('.home__unit', u.el) || q('.home__unitIW', u.el) || u.el, hay, 2000);
    lista = qav('.home__courseListItem', caja());
    if (!lista.length) lista = qav('.home__courseListItem');   // por si ED pinta la lista fuera de la tarjeta
    if (!lista.length) return false;
    const numL = x => +((txt(q('.home__courseListItemNumber', x)).match(/\d+/) || [0])[0]);
    // AJUSTADA v21.11: preferida puede ser una función (p. ej. el ítem "Unit Test"); si ninguno cumple → false
    if (typeof preferida === 'function' && !lista.some(preferida)) return false;
    const it = (typeof preferida === 'function' && lista.find(preferida)) || (preferida && lista.find(x => numL(x) === preferida)) || lista.find(x => { const pr = this.progresoLeccion(x); return pr != null && pr < 100; }) || lista[0];
    const link = q('.home__courseListItemLink', it) || it;
    log('🧭 Unidad', u.n, '→ lección', txt(q('.home__courseListItemNumber', it)) + ' ' + txt(q('.home__courseListItemName', it)));
    click(link);
    await sleep(5000);
    return true;
  }
  static async irHome() {
    const s = this.get(); if (s) { s.phase = 'home'; this.set(s); }
    try { localStorage.setItem('ed:saliendo', String(Date.now())); } catch (e) {}   // NUEVO v21.7: el aviso "test sin enviar" → Continue
    const home = qv('.sitemenu__itemHome--learningArea a') || qv('.sitemenu__itemHome--learningArea') || qv('.sitemenu__itemHome a') || qv('.sitemenu__itemHome');
    if (home) click(home); else if (s && s.homeUrl) location.href = s.homeUrl;
    await sleep(4000);
    return { did: 'sweep_home' };
  }

  // ===================== VARIOS CURSOS EN EL HOME (NUEVO v21.16) =====================
  // Hugo (03/11): Roy y Mateo tienen "UPB Beginners 1" y "UPB Beginners 2" en el carrusel del Home (flechas ‹ ›).
  // "Está bien que lo hagas todo, hazlo igual" → al terminar un curso (completar + tests < 100), el bot pasa con la
  // flecha › al siguiente curso que no hizo en esta corrida y lo hace entero. El nombre del curso se VERIFICA después de
  // cada flecha; si ninguna flecha cambia el curso → reporte con el HTML del carrusel (para afinarlo) y termina.
  // Las clases de las flechas no se conocen (no hay dump del carrusel): se prueban candidatas, de a una.
  static flechasCurso() {
    const titulo = qa('h1, h2, h3').filter(vis).find(e => /UPB|Beginners|Basic|Intermediate|Advanced|Elementary|Level/i.test(txt(e)) && txt(e).length < 60);
    const tr = titulo ? titulo.getBoundingClientRect() : null;
    const cls = e => ((typeof e.className === 'string' ? e.className : '') + ' ' + (e.id || '') + ' ' + (e.getAttribute('aria-label') || '') + ' ' + (e.getAttribute('title') || '')).toLowerCase();
    const zona = qa('[class*="arousel"], [class*="BSslide"], [class*="slider" i], [class*="slick"], [class*="swiper"]').filter(vis);
    const todos = [...new Set([...zona.flatMap(z => qa('a, button, span, i, div, li', z)), ...qa('[class*="arrow" i], [class*="chevron" i], [class*="next" i], [class*="right" i]')])].filter(e => vis(e) && !e.closest('#ed-autopilot-hud, .sitemenu, header'));
    const r = e => e.getBoundingClientRect();
    const chico = e => r(e).width < 140 && r(e).height < 140;
    const porClase = todos.filter(e => chico(e) && /next|right|forward|siguiente|derecha/.test(cls(e)) && !/prev|left|back|izq/.test(cls(e)));
    const porLugar = tr ? todos.filter(e => chico(e) && !porClase.includes(e) && Math.abs((r(e).top + r(e).height / 2) - (tr.top + tr.height / 2)) < 220 && r(e).left > tr.right && txt(e).replace(/[›>❯→\s]/g, '').length === 0) : [];
    const lejos = e => (tr ? Math.abs(r(e).top - tr.top) : 0);
    return [...porClase.sort((a, b) => lejos(a) - lejos(b)), ...porLugar.sort((a, b) => lejos(a) - lejos(b))].slice(0, 8);
  }
  static async cambiarCurso() {
    const antes = this.curso();
    for (const f of this.flechasCurso()) {
      if (await press(f, () => { const c = this.curso(); return !!c && c !== antes; }, 2500)) { await sleep(1500); return this.curso(); }
    }
    return null;
  }
  // en el Home: si el bot está trabajando en otro curso (s.cursoObjetivo) y el carrusel muestra otro → girarlo
  static async asegurarCurso(s) {
    if (!s.cursoObjetivo || this.curso() === s.cursoObjetivo || !this.curso()) return null;
    const vistos = new Set([this.curso()]);
    for (let k = 0; k < 6; k++) {
      const c = await this.cambiarCurso();
      if (!c || vistos.has(c) && c !== s.cursoObjetivo) break;
      vistos.add(c);
      if (c === s.cursoObjetivo) { log('🎠 Carrusel del Home → curso', c); return { did: 'curso_elegido', curso: c }; }
    }
    if (this.curso() === s.cursoObjetivo) return { did: 'curso_elegido', curso: s.cursoObjetivo };
    Reporter.capture('home_no_encuentro_el_curso', { quiero: s.cursoObjetivo, veo: this.curso(), carrusel: this.htmlCarrusel() });
    s.cursoObjetivo = null; this.set(s);   // sigue con el curso que muestra el Home
    return null;
  }
  static htmlCarrusel() {
    const z = qv('[class*="arousel"]') || qv('[class*="BSslide"]') || (qa('h1, h2').filter(vis)[0] || {}).parentElement;
    return z ? z.outerHTML.replace(/<!--[\s\S]*?-->/g, '').replace(/\s+/g, ' ').slice(0, 5000) : null;
  }
  // al terminar un curso: ¿hay otro en el carrusel que no se hizo en esta corrida? → empezar con ese (y true)
  static async otroCurso(s) {
    if (CFG.todosLosCursos === false) return null;
    const actual = this.curso();
    if (!actual) return null;
    s.cursosHechos = [...new Set([...(s.cursosHechos || []), actual])]; this.set(s);
    const vistos = new Set([actual]);
    for (let k = 0; k < 6; k++) {
      const c = await this.cambiarCurso();
      if (!c) { if (k === 0 && this.flechasCurso().length) Reporter.capture('home_flecha_no_cambia_el_curso', { curso: actual, carrusel: this.htmlCarrusel() }); break; }
      if (vistos.has(c)) break;   // dio la vuelta: no hay más cursos
      vistos.add(c);
      if (!s.cursosHechos.includes(c)) {
        const s2 = this.get();
        Object.assign(s2, { active: true, mode: s2.modoInicial || (s2.testsHechos ? 'completar' : s2.mode), phase: 'home', unitsDone: [], lessonsDone: [], objHechos: [], objetivos: null, resultados: [], testsHechos: false,
          mapaHecho: false, sinMapa: false, ut: null, cursoObjetivo: c, cursosHechos: s.cursosHechos, inicio: new Date().toISOString(), fin: null });
        if (s2.mode !== 'completar' && s2.mode !== 'tests') s2.mode = 'completar';
        this.set(s2);
        log('🎠 Curso "' + actual + '" terminado → sigo con "' + c + '" (Hugo: "hazlo todo")');
        return { did: 'otro_curso', de: actual, a: c };
      }
    }
    return null;
  }

  // ===================== MODO "COMPLETAR" (NUEVO v21.3) =====================
  // Hace TODO el curso unidad por unidad (prácticas + tests); al final, si el promedio de tests < 100,
  // pasa solo al barrido de tests. Lo que no logra queda en el reporte y sigue con lo siguiente.
  static startCompletar() {
    this.set({ active: true, mode: 'completar', phase: 'home', lessonsDone: [], unitsDone: [], resultados: [], homeUrl: null, inicio: new Date().toISOString() });
    log('🚀 Modo COMPLETAR activado: todas las unidades → luego tests < 100. (__ed.barrerStop() para quitarlo)');
  }

  static async completarHome(s) {
    s.widgets = this.leerWidgets(); this.set(s);
    log('📊 Curso:', s.widgets.curso || '(no lo pude leer)', '· Course Completion', s.widgets.completion + '%', '· Average Test Score', s.widgets.avg + '%');
    // AJUSTADA v21.8: con el mapa de My Progress, las unidades pendientes son las de realización < 100 %
    const m = ProgressMap.get(), conMapa = s.mapaHecho && m && m.unidades && m.unidades.length;
    const nums = conMapa ? m.unidades.filter(x => !x.locked && (x.completion == null || x.completion < 100)).map(x => x.n) : null;
    // AJUSTADA v21.16: en modo EXPLORAR se recorren TODAS las unidades (también las terminadas), desde la lección 1
    const pend = this.unidades().filter(u => (s.explorar ? !u.bloqueada : (nums ? nums.includes(u.n) : !u.completa)) && !s.unitsDone.includes(u.n)).sort((a, b) => a.n - b.n);
    if (!pend.length && s.explorar) {
      log('🔭 EXPLORAR terminado: catálogo del nivel', Catalogo.resumen());
      { const r = await this.otroCurso(s); if (r) return r; }
      s.active = false; s.fin = new Date().toISOString(); this.set(s); window.__ed.stop();
      return { did: 'explorar_fin', catalogo: Catalogo.resumen() };
    }
    if (!pend.length) {
      // NUEVO v21.16 (idea 12 de Hugo: "rehacer al final las tareas que fallaron, con más paciencia") — REPASO: las unidades
      // donde algo falló en esta corrida se recorren UNA vez más, con el doble de paciencia y un intento más por tarea
      if (!s.repasoHecho && CFG.repaso !== false) {
        const malas = [...new Set(Object.values(Tablero.get().pasos || {}).filter(p => Object.values(p.tareas || {}).some(v => v === 'falla' || v === 'saltado')).map(p => p.u))].filter(Boolean);
        s.repasoHecho = true;
        if (malas.length) { Object.assign(s, { repaso: true, unitsDone: s.unitsDone.filter(u => !malas.includes(u)) }); this.set(s); log('🔁 REPASO: vuelvo a las unidades con fallos (' + malas.join(', ') + ') con más paciencia'); return { did: 'repaso', unidades: malas }; }
        this.set(s);
      }
      if (s.repaso) { s.repaso = false; this.set(s); }
      // NUEVO v21.11: unidades recorridas → Unit Tests sin hacer o < 100 (los que están en 100 no)
      { const r = await UnitTests.enHome(s, true); if (r) return r; }
      // NUEVO v21.17 — VERIFICACIÓN FINAL con My Progress: lo que cuenta es lo que ED marcó, no lo que el bot cree. Se
      // vuelve a leer el mapa UNA vez; si ED muestra unidades < 100 %, se recorren de nuevo (lo que ya falló 2 veces se salta)
      // AJUSTADA v21.22: solo verifica/rehace si quedan tests <100 por los que NO se rindió ya en esta corrida. Sin esto,
      // como siempre hay quizzes de audio <100, reseteaba unitsDone y rehacía TODO el curso una y otra vez → atascado.
      const bajosM = conMapa ? ProgressMap.testsBajos(m) : [];
      const quedaReal = !(bajosM.length && bajosM.every(o => Corrida.fallos('test100|' + o.unidad + '|' + o.leccion)));
      if (!s.verificado && s.mapaHecho && CFG.verificarFinal !== false && quedaReal) {
        Object.assign(s, { verificado: true, mapaHecho: false, unitsDone: [] }); this.set(s);
        log('🔎 Verificación final: releo My Progress para ver qué marcó ED de verdad');
        return { did: 'verificar_my_progress' };
      }
      // AJUSTADA v21.22: vuelve al barrido SOLO por los tests <100 que no se rindieron ya, y con tope duro de 2 vueltas
      // (red de seguridad). Si todo lo que queda <100 ya se rindió, TERMINA aunque el promedio sea <100 (nunca se traba).
      const bajosQuedan = conMapa ? ProgressMap.testsBajos(m).some(o => !Corrida.fallos('test100|' + o.unidad + '|' + o.leccion)) : (s.widgets.avg != null && s.widgets.avg < 100);
      if (!s.testsHechos && (s.testsPases || 0) < 2 && bajosQuedan) {
        Object.assign(s, { mode: 'tests', phase: 'home', unitsDone: [], lessonsDone: [], objHechos: [], testsHechos: true, mapaHecho: false, testsPases: (s.testsPases || 0) + 1 }); this.set(s);
        log('🧭 Unidades recorridas; promedio de tests', s.widgets.avg + '% → barrido de tests < 100 (que no se rindieron)');
        return { did: 'completar_a_tests' };
      }
      { const r = await this.otroCurso(s); if (r) return r; }   // NUEVO v21.16: el siguiente curso del carrusel
      s.active = false; s.fin = new Date().toISOString(); this.set(s);
      log('🏁 COMPLETAR terminado.', s.widgets);
      window.__ed.stop();
      return { did: 'completar_fin', widgets: s.widgets };
    }
    const u = pend[0];
    const lu = s.explorar ? { n: 1 } : conMapa ? (m.unidades.find(x => x.n === u.n) || { lecciones: [] }).lecciones.find(l => !l.terminado) : null;   // NUEVO v21.8 (v21.16: explorar → lección 1)
    Object.assign(s, { phase: 'entering_unit', unitTarget: u.n, unitStart: Date.now() }); this.set(s);
    if (!(await this.abrirUnidad(u, lu ? lu.n : null))) {
      Reporter.capture('home_no_abre_lista_de_lecciones', { unidad: u.n, titulo: u.t });
      const s2 = this.get(); s2.unitsDone.push(u.n); s2.phase = 'home'; this.set(s2);
      return { did: 'completar_unidad_fallida', unidad: u.n };
    }
    return { did: 'completar_abre_unidad', unidad: u.n };
  }

  static async completarStep(s) {
    if (s.phase === 'entering_unit' || s.phase === 'home') { s.phase = 'in_unit'; s.unitStart = s.unitStart || Date.now(); s.unitTarget = s.unitTarget || this.unitNum(); this.set(s); }
    const u = this.unitNum();
    if (s.unitTarget && u && u !== s.unitTarget) {   // ED pasó sola a la unidad siguiente
      if (!s.unitsDone.includes(s.unitTarget)) s.unitsDone.push(s.unitTarget);
      Object.assign(s, { unitTarget: u, unitStart: Date.now() }); this.set(s);
      log('🧭 Pasé a la unidad', u);
    }
    // Atasco: misma pantalla 6 pasos seguidos, o demasiado tiempo en la unidad
    const firma = NavigationManager.screenSig() + '|' + (TestManager.isScore() ? 'score' : '') + '|' + (TestManager.isReview() ? 'rev' : '');
    TestSweep._same = firma === TestSweep._firma ? (TestSweep._same || 0) + 1 : 0; TestSweep._firma = firma;
    // NUEVO v21.16 — puntaje 100 % del ÚLTIMO test de la unidad ("To go to the next lesson click on the next arrow",
    // pero no hay lección siguiente: 8 atascos falsos en las corridas del 02/11) → fin de unidad, sin atasco
    if (TestSweep._same >= 2 && TestManager.isScore() && TestManager.scorePct() === 100) {
      const a = await this.avanzar();
      if (a) { TestSweep._same = 0; log('🧭 Puntaje 100 % y Next no avanza → paso a', a); return { did: 'completar_avance', a }; }
      const f = await this.finDeUnidad('puntaje 100 %'); if (f) { TestSweep._same = 0; return { did: 'fin_de_unidad', a: f }; }
    }
    const min = (Date.now() - (s.unitStart || Date.now())) / 60000;
    const tope = min > (CFG.maxMinPorUnidad || 150);
    if (TestSweep._same >= 6 || tope) {
      TestSweep._same = 0;
      // AJUSTADA v21.7: si el "pendiente" es siempre el MISMO (corrida de Nelson: el mismo test 257 veces en 2,5 h),
      // a la 3.ª vez se da por perdido y se sigue con la siguiente unidad.
      const dondeAhora = this.unitNum() + '|' + txt(qv('.learning__dropDownListTitleW--lessons')) + '|' + txt(qv('.learning__dropDownListTitleW--steps'));
      // AJUSTADA v21.10 — 2.ª corrida de Jose (unidad 12): saltaba ALTERNANDO Drama ↔ Family y el conteo "seguido" se
      // reiniciaba en cada cambio (40 min). Ahora se cuentan los atascos de CADA lugar.
      // AJUSTADA v21.11 (regla 4 de Hugo): 2 atascos en el mismo lugar (antes 3) → unidad perdida, se sigue.
      TestSweep._saltosPor = TestSweep._saltosPor || {};
      TestSweep._saltos = TestSweep._saltosPor[dondeAhora] = (TestSweep._saltosPor[dondeAhora] || 0) + 1;
      const mismo = TestSweep._saltos >= 2;
      // AJUSTADA v21.12: el reporte (dump completo) se toma en CADA atasco, no solo en el 2.º
      Reporter.capture('atascado_en_el_mismo_lugar', { donde: dondeAhora, veces: TestSweep._saltos, diagnostico: Explorador.diagnostico() });   // AJUSTADA v21.16: + por qué
      try { localStorage.setItem('ed:saliendo', String(Date.now())); } catch (e) {}
      if (!tope) {
        // NUEVO v21.12 — corrida de Mateo (02/11): la UNIDAD 8 ENTERA quedó sin hacer. Atascado en "Lesson 2 · Step 1:
        // Explore" (Next no avanzaba), "voy a lo pendiente" lo devolvía AL MISMO paso y al 3.er atasco se abandonaba
        // la unidad (lecciones 2–6 sin tocar). Igual con Roy y Jose en el test ya hecho de la lección 1 (U3, U5, U7,
        // U8): volvía al Explore pendiente y abandonaba. Ahora PRIMERO se avanza (siguiente paso; si es el último, la
        // siguiente lección) y solo al final de la unidad se vuelve a lo pendiente (una vez por lugar).
        // NUEVO v21.15 — 6 corridas del 02/11: tras recargar, ED deja la página SIN CARGAR (test sin preguntas ni botones,
        // pasos con tareas pero ninguna activa y Next que no avanza). Avanzar por el desplegable no sirve (los pasos
        // siguientes tampoco cargan: así se marcaban lecciones enteras como atascadas). Lo que lo arreglaba SIEMPRE era
        // ir al Home y volver a entrar → eso primero, una vez por lugar; si vuelve a pasar ahí, se avanza como antes.
        const roto = !TestManager.isTestStart() && ((!NavigationManager.curTask() && NavigationManager.tasks().length > 0) || (TestManager.inTest() && MainEngine.detectKind() === 'mcq_default'));
        if (roto && !Corrida.fallos('rehome|' + dondeAhora)) {
          Corrida.fallo('rehome|' + dondeAhora);
          log('🏠 ED dejó esta página sin cargar → voy al Home y vuelvo a entrar');
          return Object.assign(await this.irHome(), { motivo: 'pagina_sin_cargar' });
        }
        const a = await this.avanzar();
        if (a) { log('🧭 Atasco → avanzo a', a); return { did: 'completar_avance', a }; }
        if (!mismo) { const r = await DropdownNav.gotoNextIncomplete(); if (r) { log('🧭 Atasco → voy a lo pendiente:', r); return { did: 'completar_salto', a: r }; } }
      } else Reporter.capture('unidad_sin_terminar_por_tiempo', { unidad: u, minutos: Math.round(min) });
      const s2 = this.get(); if (!s2.unitsDone.includes(u)) s2.unitsDone.push(u); this.set(s2);
      log('🏁 Unidad', u, tope ? 'cortada por tiempo' : 'sin pendientes', '→ Home');
      return await this.irHome();
    }
    return null;   // flujo normal: prácticas y tests
  }

  // NUEVO v21.16 — FIN DE UNIDAD: el test de la ÚLTIMA lección ya está hecho (o su puntaje es 100 %) y no hay paso ni
  // lección siguiente. En las 6 corridas del 02/11 el bot se quedaba ahí ~30 s ("test_ya_terminado" ×6 o el puntaje
  // "To go to the next lesson click on the next arrow" que no lleva a ningún lado), lo anotaba como ATASCO (25 reportes
  // falsos, ❌ en el tablero) y volvía atrás a lo pendiente que ya había fallado. Ahora:
  //   • si en esta unidad no falló nada en esta corrida y ED aún muestra algo pendiente → ir ahí UNA vez;
  //   • si no (o ya se intentó) → unidad terminada → Home → la siguiente.
  // Solo en el modo completar; en los otros modos devuelve null (sigue como antes).
  static async finDeUnidad(motivo) {
    const s = this.get(); if (!s || !s.active || s.mode !== 'completar') return null;
    // solo si DE VERDAD es el final: ni paso ni lección siguiente en los desplegables (si los hay y avanzar() no pudo,
    // es otro problema → lo de siempre: atasco con su reporte)
    const num = t => +((String(t).match(/^(\d+)\s*\./) || [])[1] || 0);
    const pasoAct = +stepNum(NavigationManager.stepLabel()) || 0, lecAct = +lessonNum(NavigationManager.lessonLabel()) || 0;
    if (!DropdownNav.items('lessons').length) return null;   // sin la lista de lecciones no se puede saber si es el final
    if (DropdownNav.items('steps').some(x => num(x.t) > pasoAct) || DropdownNav.items('lessons').some(x => num(x.t) > lecAct)) return null;
    const u = this.unitNum();
    const fallasAca = Object.values(Tablero.get().pasos || {}).some(p => p.u === u && Object.values(p.tareas || {}).some(v => v === 'falla' || v === 'saltado'));
    if (!fallasAca && !Corrida.fallos('fin|' + u)) {
      Corrida.fallo('fin|' + u);
      const r = await DropdownNav.gotoNextIncomplete();
      if (r) { log('🧭 Fin de la unidad', u, '(' + motivo + ') → ED todavía muestra algo pendiente:', r); return 'pendiente ' + r; }
    }
    const s2 = this.get(); if (!s2.unitsDone.includes(u)) s2.unitsDone.push(u); this.set(s2);
    log('🏁 Unidad', u, 'al final (' + motivo + ')' + (fallasAca ? ' — lo que falló ya está en el reporte' : '') + ' → Home');
    await this.irHome();
    return 'home';
  }

  // NUEVO v21.17 — RUTA DIRECTA: si este paso ya está entero hecho (todas sus tareas ✓ y el paso "Completed"), en vez de
  // pulsar Next tarea por tarea se salta por el desplegable a lo PRIMERO pendiente (de esta lección o la siguiente).
  // Solo en completar; una vez por lugar en la corrida. Si no hay nada pendiente → null (Next de siempre).
  static async saltarHecho() {
    const s = this.get(); if (!s || !s.active || s.mode !== 'completar' || s.explorar || CFG.rutaDirecta === false) return null;
    const ts = NavigationManager.tasks(); if (ts.length < 2 || !ts.every(t => t.done) || !TestManager.yaTerminado()) return null;
    const lugar = 'ruta|' + this.unitNum() + '|' + NavigationManager.lessonLabel() + '|' + NavigationManager.stepLabel();
    if (Corrida.fallos(lugar)) return null; Corrida.fallo(lugar);
    const antes = NavigationManager.screenSig();
    const r = await DropdownNav.gotoNextIncomplete();
    if (r && NavigationManager.screenSig() !== antes) { log('⏩ Ruta directa: paso ya hecho → voy a lo pendiente (' + r + ')'); return r; }
    return null;
  }

  // NUEVO v21.12 — avanzar por los desplegables: siguiente paso de esta lección o, si es el último, la siguiente lección.
  // Se VERIFICA que cambió la lección o el paso; si no cambió nada → null.
  static async avanzar() {
    const num = t => +((String(t).match(/^(\d+)\s*\./) || [])[1] || 0);
    const antes = NavigationManager.lessonLabel() + '|' + NavigationManager.stepLabel();
    const cambio = () => NavigationManager.lessonLabel() + '|' + NavigationManager.stepLabel() !== antes;
    const pasoAct = +stepNum(NavigationManager.stepLabel()) || 0;
    const pasos = DropdownNav.items('steps').map(x => num(x.t)).filter(n => n > pasoAct).sort((a, b) => a - b);
    if (pasos.length && await DropdownNav.gotoStep(pasos[0]) && await waitFor(cambio, 4000, 300)) return 'paso ' + pasos[0];
    const lecAct = +lessonNum(NavigationManager.lessonLabel()) || 0;
    const lecs = DropdownNav.items('lessons').map(x => num(x.t)).filter(n => n > lecAct).sort((a, b) => a - b);
    if (lecs.length && await DropdownNav.gotoLesson(lecs[0]) && await waitFor(cambio, 4000, 300)) return 'lección ' + lecs[0];
    return null;
  }

  // Fuera del área de lecciones (Home u otra página)
  static async pageStep() {
    const s = this.get(); if (!s || !s.active) return null;
    if (!/^https?:$/.test(location.protocol)) return { did: 'sweep_pagina_en_blanco' };   // NUEVO v21.6: about:blank no cuenta
    // NUEVO v21.6: "Tu sesión no está más activa en tu dispositivo" (ED cerró la sesión: la cuenta se abrió en otro
    // lugar o venció) → Aceptar y esperar el login (lo hace el robot de la nube, o tú si estás en tu PC).
    if (/no est[aá] m[aá]s activa|no longer active|vuelve a acceder/i.test((document.body && document.body.innerText) || '')) {   // solo texto VISIBLE
      Reporter.capture('sesion_cerrada_por_ed', { nota: '¿Se abrió esta cuenta en otro lugar mientras corría el bot?' });
      const ok = qa('button, a, input[type=button]').filter(vis).find(b => /^(aceptar|accept|ok)$/i.test(txt(b) || b.value || ''));
      if (ok) { click(ok); await sleep(2500); }
      return { did: 'sesion_cerrada_por_ed' };
    }
    if (/#\/login/i.test(location.href) || qv('input[name="userName"]')) return { did: 'esperando_login' };   // sin sesión: no anotar fallos
    // NUEVO v21.8 — My Progress: leer el mapa (unidades, lecciones, Last Test Score) y volver al Home
    if (ProgressMap.isPage()) {
      if (s.mapaHecho) { const r = await UnitTests.enMyProgress(s); if (r) return r; }   // NUEVO v21.11
      const homeUrl = s.homeUrl || location.href.split('#')[0] + '#/home';
      if (!s.mapaHecho) {
        const mapa = await ProgressMap.leer();
        Object.assign(s, { mapaHecho: true, sinMapa: !mapa.unidades.length, objetivos: ProgressMap.testsBajos(mapa).filter(o => o.leccion > 0 && !Corrida.fallos('test100|' + o.unidad + '|' + o.leccion)), objHechos: s.objHechos || [], phase: 'home', homeUrl, widgets: mapa.widgets.completion != null ? mapa.widgets : s.widgets });
        this.set(s);
        if (!mapa.unidades.length) Reporter.capture('my_progress_sin_unidades');
      }
      location.href = homeUrl; await sleep(4000);
      // NUEVO v21.18 (idea 76): modo AUDITORÍA → solo leer My Progress de la cuenta (la tabla sale en el tablero) y terminar
      if (s.auditoria) { const s3 = this.get(); s3.active = false; s3.fin = new Date().toISOString(); this.set(s3); log('📋 Auditoría lista: My Progress leído'); window.__ed.stop(); return { did: 'auditoria_fin' }; }
      return { did: 'mapa_leido', tests_bajos: (s.objetivos || []).length };
    }
    if (/#\/home/i.test(location.href) || qv('.home__unitW')) {
      s.homeUrl = location.href.split('#')[0] + '#/home'; this.set(s);
      // NUEVO v21.16: trabajando en otro curso del carrusel → que el Home muestre ESE curso antes de nada
      if (s.cursoObjetivo) { const r = await this.asegurarCurso(s); if (r) return r; }
      // NUEVO v21.8: antes de nada, leer My Progress (una vez por fase); si no se puede, se sigue sin mapa
      if (!s.mapaHecho && !s.sinMapa) {
        if (await ProgressMap.ir()) return { did: 'voy_a_my_progress' };
        s.sinMapa = true; this.set(s); Reporter.capture('no_pude_abrir_my_progress');
      }
      // NUEVO v21.11: un Unit Test a medio camino (buscándolo o recién salido de él)
      if (s.ut && s.ut.actual) { const r = await UnitTests.enHome(s, s.mode === 'completar'); if (r) return r; }
      if (s.mode !== 'completar' && s.mapaHecho && Array.isArray(s.objetivos)) {   // NUEVO v21.8: barrido con mapa
        const o = this.pendientesObj(s)[0];
        if (!o) {
          // NUEVO v21.11: antes de terminar, los Unit Tests < 100 (según My Progress)
          { const r = await UnitTests.enHome(s, false); if (r) return r; }
          { const r = await this.otroCurso(s); if (r) return r; }   // NUEVO v21.16: el siguiente curso del carrusel
          s.active = false; s.fin = new Date().toISOString(); this.set(s);
          // AJUSTADA v21.11: el mensaje decía "no quedan tests < 100" aunque quedara uno del que se rindió
          const rendidos = (s.resultados || []).filter(r => /sin 100/.test(r.nota || ''));
          log(rendidos.length ? '🏁 BARRIDO TERMINADO. Quedaron < 100 (anotados en el reporte): ' + rendidos.map(r => 'U' + r.unidad + ' ' + r.leccion + ' (' + r.pct + ' %)').join(', ') : '🏁 BARRIDO COMPLETO: no quedan tests < 100.');
          window.__ed.stop(); return { did: 'sweep_finished', resultados: s.resultados };
        }
        const u = this.unidades().find(x => x.n === o.unidad);
        if (!u) { s.objHechos.push(o.unidad + '|' + o.leccion); this.set(s); Reporter.capture('objetivo_sin_unidad_en_home', o); return { did: 'objetivo_saltado', o }; }
        Object.assign(s, { phase: 'entering_unit', unitTarget: u.n }); this.set(s);
        log('🎯 Voy al test < 100: unidad', o.unidad, 'lección', o.leccion, '(' + o.test + ' %)');
        if (!(await this.abrirUnidad(u, o.leccion))) { s.objHechos.push(o.unidad + '|' + o.leccion); this.set(s); Reporter.capture('home_no_abre_lista_de_lecciones', { unidad: u.n }); }
        return { did: 'sweep_open_unit', unidad: u.n, leccion: o.leccion };
      }
      if (s.mode === 'completar') return await this.completarHome(s);
      s.widgets = this.leerWidgets(); this.set(s);
      const units = this.unidades();
      // AJUSTADA v21.6: todas las unidades aún no revisadas en este barrido (antes solo las posteriores a la última)
      const sig = units.filter(u => !s.unitsDone.includes(u.n)).sort((a, b) => a.n - b.n)[0];
      if (!sig) {
        { const r = await this.otroCurso(s); if (r) return r; }   // NUEVO v21.16: el siguiente curso del carrusel
        s.active = false; s.fin = new Date().toISOString(); this.set(s);
        log('🏁 BARRIDO COMPLETO. Resultados:', s.resultados);
        if (!units.length) Reporter.capture('barrido_home_sin_unidades');
        window.__ed.stop();
        return { did: 'sweep_finished', resultados: s.resultados };
      }
      Object.assign(s, { phase: 'entering_unit', unitTarget: sig.n }); this.set(s);
      log('🧭 Barrido: entrando a la unidad', sig.n, sig.t);
      // AJUSTADA v21.3: pulsar la tarjeta solo DESPLIEGA la lista; hay que pulsar una lección para entrar
      if (!(await this.abrirUnidad(sig))) {
        Reporter.capture('home_no_abre_lista_de_lecciones', { unidad: sig.n });
        const s2 = this.get(); s2.unitsDone.push(sig.n); s2.phase = 'home'; this.set(s2);
      }
      return { did: 'sweep_open_unit', unidad: sig.n };
    }
    // AJUSTADA v21.3: página desconocida → anotar y, si se repite 15 veces, volver al Home (no dar vueltas sin fin)
    Reporter.capture('barrido_pagina_desconocida');
    TestSweep._unk = (TestSweep._unk || 0) + 1;
    if (TestSweep._unk >= 15 && s.homeUrl) { TestSweep._unk = 0; log('🧭 Página desconocida varias veces → vuelvo al Home'); location.href = s.homeUrl; await sleep(5000); return { did: 'sweep_unknown_go_home' }; }
    return { did: 'sweep_unknown_page' };
  }
}
