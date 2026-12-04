// HIRSCHÓWKA BISTRO — Firebase Sync FINAL v6
(function() {
  var CFG = {
    apiKey:"AIzaSyCUxzOaz6ZkgmGg9FmIoamR77N2mALayh8",
    authDomain:"hirschowka-bistro.firebaseapp.com",
    databaseURL:"https://hirschowka-bistro-default-rtdb.europe-west1.firebasedatabase.app",
    projectId:"hirschowka-bistro",
    storageBucket:"hirschowka-bistro.firebasestorage.app",
    messagingSenderId:"885932311557",
    appId:"1:885932311557:web:235c065b0eba7e0cafc86c"
  };

  function load(url, cb) {
    var s = document.createElement('script');
    s.src = url; s.onload = cb; s.onerror = cb;
    document.head.appendChild(s);
  }

  function getArr(val) {
    if (!val) return [];
    var a = Array.isArray(val) ? val : Object.values(val);
    // Sortuj po czasie złożenia (id lub timestamp) żeby kolejność była właściwa
    a = a.filter(function(o){ return o && o.id; });
    a.sort(function(a,b){
      var ta = a.timestamp||a.time||a.id||'';
      var tb = b.timestamp||b.time||b.id||'';
      return ta < tb ? -1 : ta > tb ? 1 : 0;
    });
    return a;
  }

  // firebase-app-compat.js MUSI wczytać się jako pierwszy — definiuje globalny
  // obiekt 'firebase', do którego doczepiają się pozostałe moduły. Reszta
  // (database/auth/storage) nie zależy od siebie nawzajem, więc ładujemy je
  // RÓWNOLEGLE zamiast po kolei — skraca to czas startu Firebase, co ma
  // znaczenie zwłaszcza na słabszym WiFi w bistro (mniej czasu = mniejsza
  // szansa na zerwanie połączenia w trakcie startu panelu).
  load('https://www.gstatic.com/firebasejs/12.17.1/firebase-app-compat.js', function() {
    var _pending = 3;
    function _ready(){ _pending--; if (_pending === 0) init(); }
    load('https://www.gstatic.com/firebasejs/12.17.1/firebase-database-compat.js', _ready);
    load('https://www.gstatic.com/firebasejs/12.17.1/firebase-auth-compat.js', _ready);
    load('https://www.gstatic.com/firebasejs/12.17.1/firebase-storage-compat.js', _ready);
  });

  function init() {

    if (!firebase.apps.length) firebase.initializeApp(CFG);
    var db = firebase.database();
    var auth = firebase.auth();
    var storage = firebase.storage();

    // Zdjęcia dań w Firebase Storage — używane przez panel przy zapisie/edycji
    // dania, żeby w tablicy 'menu' trzymać tylko link do zdjęcia, a nie całe
    // dane obrazu (base64). Patrz ARCHITECTURE.md — problem z wolnym/nieudanym
    // zapisem menu przy rosnącej liczbie dań ze zdjęciami.
    window._firebase = { db: db, storage: storage };
    window._firebaseReady = true;

    var path = window.location.pathname;
    var isPanelPath = path.indexOf('panel') >= 0;

    var isPanel  = isPanelPath;
    var isApp    = path.indexOf('app') >= 0;
    var isClient = !isPanel && !isApp;

    if (isPanelPath) {
      // Panel — Firebase Auth email+hasło
      // Jawnie wymuś trwałą sesję (przetrwa zamknięcie karty/przeglądarki, usypianie
      // ekranu) — obronnie, na wypadek gdyby przeglądarka na konkretnym tablecie
      // z jakiegoś powodu nie stosowała tego domyślnie
      auth.setPersistence(firebase.auth.Auth.Persistence.LOCAL).catch(function(e){
        console.warn('[Auth] Nie udało się ustawić trwałości LOCAL:', e.message);
      });
      // Wywołaj _onAuthReady gdy jest gotowy
      if (typeof window._onAuthReady === 'function') {
        window._onAuthReady(auth);
      } else {
        // _onAuthReady nie jest jeszcze zdefiniowany — poczekaj
        window._fbAuth = auth;
        var _authInterval = setInterval(function(){
          if (typeof window._onAuthReady === 'function') {
            clearInterval(_authInterval);
            window._onAuthReady(auth);
          }
        }, 50);
      }
    } else {
      // Strona klienta i app — loguj anonimowo, ale TYLKO gdy nikt nie jest zalogowany.
      // UWAGA (28.10.2026): panel i strona klienta dzielą sesję Firebase w tej samej
      // przeglądarce (ta sama domena). Bezwarunkowe signInAnonymously() zastępowało
      // zalogowanie e-mailem w otwartym panelu (wylogowanie panelu), a panel w
      // odpowiedzi wylogowywał sesję anonimową — zamówienia klienta były wtedy
      // odrzucane (PERMISSION_DENIED). Jeśli w przeglądarce jest już zalogowany
      // panel, strona klienta po prostu korzysta z tej sesji.
      var _anonPending = false;
      auth.onAuthStateChanged(function(u) {
        if (u || _anonPending) return;
        _anonPending = true;
        auth.signInAnonymously().catch(function(e){
          console.warn('[Auth] Logowanie anonimowe nieudane:', e.message);
        }).then(function(){ _anonPending = false; });
      });
    }

    // WAŻNE: reguły bazy Firebase wymagają zalogowania (auth != null) do
    // KAŻDEGO odczytu i zapisu. Logowanie (anonimowe na stronie klienta,
    // e-mail/hasło w panelu) kończy się ASYNCHRONICZNIE — jeśli podłączymy
    // nasłuchiwanie danych (menu, zamówienia, itd.) ZANIM się zakończy,
    // Firebase odrzuci próbę ("permission_denied"), a co gorsza SAM SIĘ NIE
    // PONAWIA później, nawet po udanym zalogowaniu chwilę potem. Efekt: menu
    // czasem w ogóle się nie ładuje (zostaje "zawieszone" na szkielecie
    // ładowania) — zwłaszcza gdy logowanie trwa nieco dłużej (wolniejsze
    // połączenie). Dlatego całe właściwe nasłuchiwanie danych odpalamy
    // dopiero, gdy onAuthStateChanged potwierdzi, że user faktycznie istnieje.
    var _listenersStarted = false;
    auth.onAuthStateChanged(function(user) {
      // Panel: nasłuch danych dopiero po zalogowaniu e-mailem — sesja anonimowa
      // (np. z otwartej w tej samej przeglądarce strony klienta) nie ma dostępu
      // do danych panelu, a odrzucone nasłuchy Firebase same się nie ponawiają.
      if (user && isPanelPath && user.isAnonymous) return;
      if (user && !_listenersStarted) {
        _listenersStarted = true;
        startDataListeners();
      }
    });

    function startDataListeners() {

    // ═══ PANEL ═══
    if (isPanel) {
      // Zamówienia real-time → callback panelu
      db.ref('orders').on('value', function(snap) {
        var arr = getArr(snap.val());
        console.log('[FB] Zamowienia:', arr.length);
        // Nie nadpisuj localStorage jeśli panel właśnie zapisywał zamówienia
        var lastWrite = (window._ordersLastWrite || 0);
        if (Date.now() - lastWrite >= 8000) {
          localStorage.setItem('orders', JSON.stringify(arr));
        }
        if (typeof window.onFirebaseOrders === 'function') {
          window.onFirebaseOrders(arr);
        }
      });

      // Menu real-time → aktualizuj panel TYLKO jeśli panel nie ma lokalnych danych
      // (nie nadpisuj gdy obsługa właśnie edytowała menu)
      // Śledź kiedy panel ostatnio zapisał menu lokalnie
      var _trackKeys = ['menu','addons','params','rewards','loyalty-history','cross','customers','coupons','schedule','holidays','sms-campaign-history','delivery-zones','delivery-paused'];
      var _localWriteTs = {};
      var __origSet = localStorage.setItem.bind(localStorage);
      localStorage.setItem = function(key, value) {
        // Pełna pamięć przeglądarki (limit ~5 MB) NIE może przerywać nasłuchów
        // Firebase — 28.10.2026 przez wyjątek z setItem tablet nie dostawał
        // nowych zamówień (callback zamówień nie dochodził do onFirebaseOrders).
        try {
          __origSet(key, value);
        } catch (e) {
          console.warn('[FB] Pamięć przeglądarki: nie zapisano "' + key + '" (' + (e && e.message) + ')');
          return;
        }
        if (_trackKeys.indexOf(key) >= 0) {
          _localWriteTs[key] = Date.now();
        }
      };

      // WAŻNE: gdy poniższe nasłuchiwania POMIJAJĄ przychodzącą aktualizację
      // (bo panel właśnie coś zapisał lokalnie), to pominięcie było wcześniej
      // OSTATECZNE — .on('value') odpala się tylko przy faktycznej zmianie
      // danych w Firebase, nie cyklicznie, więc pominięta aktualizacja
      // zostawała nieaktualna aż do zupełnie innej, kolejnej zmiany (czasem
      // wiele minut później). Ta funkcja planuje jednorazowe "dogonienie" —
      // świeży odczyt tuż po wygaśnięciu okna ochronnego, żeby żadna pominięta
      // zmiana nie została zgubiona na dłużej niż samo okno ochronne + chwila.
      function scheduleCatchUp(key, protectionMs, processFn) {
        setTimeout(function(){
          var lastWrite = _localWriteTs[key] || 0;
          if (Date.now() - lastWrite >= protectionMs) {
            db.ref(key).once('value').then(function(snap){ processFn(snap.val()); }).catch(function(){});
          } else {
            // Ktoś zapisał lokalnie znowu w międzyczasie — spróbuj ponownie później
            scheduleCatchUp(key, protectionMs, processFn);
          }
        }, protectionMs + 500);
      }

      // WAŻNE (28.10.2026): wcześniej ta funkcja ustawiała window.menuData, ale panel
      // trzyma menu w zmiennej `let menuData` — to DWIE RÓŻNE zmienne. Panel nigdy więc
      // nie dostawał świeżego menu z serwera i przy zapisie wysyłał swoją starą kopię
      // z chwili otwarcia, cofając zmiany zrobione na drugim urządzeniu.
      // Teraz: panel.html udostępnia window._applyFreshMenu(), które podmienia menu
      // panelu na świeże dane z serwera.
      function processMenu(val) {
        if (!val) return;
        var fresh = JSON.stringify(val);
        if (localStorage.getItem('menu') !== fresh) localStorage.setItem('menu', fresh);
        function apply() {
          try {
            var arr = Array.isArray(val) ? val : Object.values(val);
            arr = arr.filter(function(d){ return d && d.name; });
            if (typeof window._applyFreshMenu === 'function') window._applyFreshMenu(arr);
          } catch(e) { console.warn('[FB] Menu: błąd odświeżenia panelu', e); }
        }
        if (window._panelMenuReady && typeof window._applyFreshMenu === 'function') {
          apply();
        } else {
          var _r = 0;
          var _w = setInterval(function(){
            _r++;
            if ((window._panelMenuReady && typeof window._applyFreshMenu === 'function') || _r > 40) {
              clearInterval(_w);
              apply();
            }
          }, 250);
        }
      }
      db.ref('menu').on('value', function(snap) {
        var val = snap.val();
        if (!val) return;
        // Nie nadpisuj jeśli panel zapisywał menu w ostatnich 10 sekundach
        var lastWrite = _localWriteTs['menu'] || 0;
        if (Date.now() - lastWrite < 10000) {
          console.log('[FB] Menu: pomijam nadpisanie — lokalny zapis jest świeży (dogonię za chwilę)');
          scheduleCatchUp('menu', 10000, processMenu);
          return;
        }
        processMenu(val);
      });

      // Historia kampanii SMS — real-time, żeby żadne urządzenie nigdy nie nadpisało
      // prawdziwej historii swoją nieaktualną/pustą lokalną kopią
      function processSmsHistory(val) {
        var arr = val ? (Array.isArray(val) ? val : Object.values(val)) : [];
        arr = arr.filter(function(h){ return h; });
        var fresh = JSON.stringify(arr);
        var stored = localStorage.getItem('sms-campaign-history');
        if (stored === fresh) return;
        localStorage.setItem('sms-campaign-history', fresh);
        if (typeof window.onFirebaseSmsHistory === 'function') {
          window.onFirebaseSmsHistory(arr);
        }
      }
      db.ref('sms-campaign-history').on('value', function(snap) {
        var val = snap.val();
        var lastWrite = _localWriteTs['sms-campaign-history'] || 0;
        if (Date.now() - lastWrite < 5000) { scheduleCatchUp('sms-campaign-history', 5000, processSmsHistory); return; }
        processSmsHistory(val);
      });

      // Strefy dostaw real-time (04.12.2026) — wcześniej panel pobierał strefy z bazy
      // TYLKO wtedy, gdy na danym urządzeniu nie było jeszcze żadnej kopii, i potem
      // przez cały czas pracował na własnej kopii. Zawieszenie strefy zrobione na
      // komputerze nie docierało do tabletu (nawet po wylogowaniu), a zapis stref z
      // urządzenia ze starą kopią nadpisywał w bazie to, co zrobiono na drugim.
      function processDeliveryZones(val) {
        var arr = val ? (Array.isArray(val) ? val : Object.values(val)) : [];
        arr = arr.filter(function(z){ return z && typeof z === 'object'; });
        if (!arr.length) return; // pusta lista w bazie — nie czyść panelu
        var fresh = JSON.stringify(arr);
        if (localStorage.getItem('delivery-zones') !== fresh) localStorage.setItem('delivery-zones', fresh);
        if (typeof window.onFirebaseDeliveryZones === 'function') window.onFirebaseDeliveryZones(arr);
      }
      db.ref('delivery-zones').on('value', function(snap) {
        var lastWrite = _localWriteTs['delivery-zones'] || 0;
        if (Date.now() - lastWrite < 3000) { scheduleCatchUp('delivery-zones', 3000, processDeliveryZones); return; }
        processDeliveryZones(snap.val());
      });

      // Przełącznik „Wstrzymaj wszystkie dostawy” (klucz delivery-paused: true/false)
      function processDeliveryPaused(val) {
        var p = (val === true);
        localStorage.setItem('delivery-paused', JSON.stringify(p));
        if (typeof window.onFirebaseDeliveryPaused === 'function') window.onFirebaseDeliveryPaused(p);
      }
      db.ref('delivery-paused').on('value', function(snap) {
        processDeliveryPaused(snap.val());
      });

      // Harmonogram (godziny otwarcia) real-time → wcześniej wczytywany TYLKO RAZ przy
      // starcie strony z localStorage, nigdy się nie odświeżał. Edycja na jednym urządzeniu
      // nie docierała do innych, które mogły później nadpisać ją z powrotem starą wersją.
      function processSchedule(val) {
        if (!val) return;
        var arr = Array.isArray(val) ? val : Object.values(val);
        var fresh = JSON.stringify(arr);
        var stored = localStorage.getItem('schedule');
        if (stored === fresh) return;
        localStorage.setItem('schedule', fresh);
        if (typeof window.onFirebaseSchedule === 'function') {
          window.onFirebaseSchedule(arr);
        }
      }
      db.ref('schedule').on('value', function(snap) {
        var val = snap.val();
        if (!val) return;
        var lastWrite = _localWriteTs['schedule'] || 0;
        if (Date.now() - lastWrite < 5000) { scheduleCatchUp('schedule', 5000, processSchedule); return; }
        processSchedule(val);
      });

      // Przerwy w pracy (holidays) — ta sama luka co schedule, ta sama naprawa
      function processHolidays(val) {
        if (!val) return;
        var arr = Array.isArray(val) ? val : Object.values(val);
        arr = arr.filter(function(h){ return h; });
        var fresh = JSON.stringify(arr);
        var stored = localStorage.getItem('holidays');
        if (stored === fresh) return;
        localStorage.setItem('holidays', fresh);
        if (typeof window.onFirebaseHolidays === 'function') {
          window.onFirebaseHolidays(arr);
        }
      }
      db.ref('holidays').on('value', function(snap) {
        var val = snap.val();
        if (!val) return;
        var lastWrite = _localWriteTs['holidays'] || 0;
        if (Date.now() - lastWrite < 5000) { scheduleCatchUp('holidays', 5000, processHolidays); return; }
        processHolidays(val);
      });

      // Historia nagród lojalnościowych — real-time, żeby flaga "zrealizowany" (used)
      // ustawiana transakcją była widoczna wszędzie, i żeby usunięcie z ryzykownej
      // pętli 1s (patrz cfg_keys) nie zostawiło panelu z nieaktualną kopią
      function processLoyaltyHistory(val) {
        if (!val) return;
        var arr = Array.isArray(val) ? val : Object.values(val);
        arr = arr.filter(function(h){ return h; });
        var fresh = JSON.stringify(arr);
        var stored = localStorage.getItem('loyalty-history');
        if (stored === fresh) return;
        localStorage.setItem('loyalty-history', fresh);
        if (typeof window.onFirebaseLoyaltyHistory === 'function') {
          window.onFirebaseLoyaltyHistory(arr);
        }
      }
      db.ref('loyalty-history').on('value', function(snap) {
        var val = snap.val();
        if (!val) return;
        var lastWrite = _localWriteTs['loyalty-history'] || 0;
        if (Date.now() - lastWrite < 5000) { scheduleCatchUp('loyalty-history', 5000, processLoyaltyHistory); return; }
        processLoyaltyHistory(val);
      });

      // Kupony real-time → aktualizuj panel z Firebase (źródło prawdy dla licznika użyć)
      // Bez tego nasłuchu licznik "used" zwiększany transakcją (np. przy realizacji kodu
      // przez klienta lub przy kasie) nie trafiał z powrotem do zmiennej `coupons` w panelu
      function processCoupons(val) {
        if (!val) return;
        var arr = Array.isArray(val) ? val : Object.values(val);
        arr = arr.filter(function(c){ return c; });
        var fresh = JSON.stringify(arr);
        var stored = localStorage.getItem('coupons');
        if (stored === fresh) return;
        localStorage.setItem('coupons', fresh);
        if (typeof window.onFirebaseCoupons === 'function') {
          window.onFirebaseCoupons(arr);
        }
      }
      db.ref('coupons').on('value', function(snap) {
        var val = snap.val();
        if (!val) return;
        // Nie nadpisuj jeśli panel zapisywał kupony w ostatnich 5 sekundach (np. dodawanie/usuwanie)
        var lastWrite = _localWriteTs['coupons'] || 0;
        if (Date.now() - lastWrite < 5000) { scheduleCatchUp('coupons', 5000, processCoupons); return; }
        processCoupons(val);
      });

      // Historia realizacji kodów (WWW + kasa) real-time → tylko odczyt, zapis przez push()
      db.ref('coupon-redemptions').on('value', function(snap) {
        var val = snap.val();
        var arr = val ? (Array.isArray(val) ? val : Object.values(val)) : [];
        arr = arr.filter(function(r){ return r; });
        window.couponRedemptions = arr;
        if (typeof window.renderCouponRedemptions === 'function') {
          window.renderCouponRedemptions();
        }
      });

      // Customers real-time → zawsze aktualizuj z Firebase (źródło prawdy)
      function processCustomers(val) {
        if (!val) return;
        // Zawsze konwertuj na tablicę — Firebase zwraca obiekt z kluczami
        var arr = Array.isArray(val) ? val : Object.values(val);
        arr = arr.filter(function(c){ return c; });
        var fresh = JSON.stringify(arr);
        var stored = localStorage.getItem('customers');
        if (stored !== fresh) {
          localStorage.setItem('customers', fresh);
        }
        // Wyrenderuj — jeśli panel gotowy od razu, jeśli nie — czekaj
        function doRender() {
          try {
            window.customers = arr;
            if (typeof window.renderCusts === 'function') window.renderCusts();
            console.log('[FB] Klienci zaktualizowani z Firebase ✓', arr.length);
          } catch(e) { console.warn('[FB] renderCusts error', e); }
        }
        if (window._panelMenuReady) {
          doRender();
        } else {
          var _retries = 0;
          var _wait = setInterval(function() {
            _retries++;
            if (window._panelMenuReady || _retries > 40) {
              clearInterval(_wait);
              doRender();
            }
          }, 250);
        }
      }
      db.ref('customers').on('value', function(snap) {
        var val = snap.val();
        if (!val) return;
        // Nie nadpisuj jeśli panel właśnie zapisywał (np. addStampByPhone) — 60s ochrona
        // 60s daje czas na propagację Firebase między urządzeniami bez ryzyka nadpisania świeżej pieczątki
        var lastWrite = _localWriteTs['customers'] || 0;
        if (Date.now() - lastWrite < 60000) { scheduleCatchUp('customers', 60000, processCustomers); return; }
        processCustomers(val);
      });

      // Synchronizuj localStorage → Firebase co 1s (tylko zmiany lokalne)
      // UWAGA: 'customers' jest celowo pominięty — zarządzany wyłącznie przez
      // addStampByPhone() i saveCustomers() bezpośrednio przez db.ref('customers/key').update()
      // Dodanie customers tutaj niszczyłoby strukturę kluczy Firebase (set() zastępuje obiekt tablicą)
      // UWAGA: 'coupons' CELOWO NIE JEST na tej liście.
      // Licznik użyć (`used`) jest teraz zarządzany wyłącznie przez bezpieczne transakcje
      // Firebase (redeemCouponAtomic — panel.html i index.html), a dodawanie/usuwanie
      // kuponów przez admina idzie przez W() (natychmiastowy, bezpośredni zapis).
      // Trzymanie 'coupons' w tej pętli powodowało realny wyścig: pętla potrafiła
      // "odbić" starą, lokalną kopię z powrotem do Firebase i cofnąć świeżo
      // zapisane zwiększenie licznika z innego urządzenia (np. zamówienia klienta).
      // UWAGA: 'loyalty-history' CELOWO NIE JEST na tej liście — ten sam powód co 'coupons':
      // flaga "used" (zrealizowany kod) jest teraz ustawiana bezpieczną transakcją Firebase
      // (markLoyaltyHistoryUsed), a ta pętla mogła cofnąć tę zmianę starą, lokalną kopią.
      // UWAGA: 'sms-campaign-history' CELOWO NIE JEST na tej liście — ten sam powód co
      // 'coupons'/'loyalty-history': zapis idzie bezpośrednim db.ref(...).set() w
      // smsMktSaveHistory(), a ta pętla, bez własnego nasłuchu odświeżającego lokalną
      // kopię, potrafiła nadpisać prawdziwą historię starą/pustą kopią z przeglądarki
      // (dokładnie to spowodowało utratę historii kampanii SMS).
      // UWAGA: 'orders' CELOWO NIE JEST na tej liście (usunięte — wcześniej tu było).
      // Ta pętla robi surowy, pełny nadpisujący zapis (db.ref(k).set(...)) bez żadnej
      // transakcji ani sprawdzenia aktualnego stanu na serwerze. Dla zamówień to
      // niebezpieczne: panel co jakiś czas i tak zapisuje świeżą kopię 'orders' do
      // localStorage z NASŁUCHU Firebase (ten sam plik, wyżej), a ta pętla wtedy
      // odsyłała tę kopię z powrotem do Firebase — jeśli w międzyczasie (nawet
      // ułamek sekundy) inne stanowisko zdążyło zmienić status zamówienia bezpieczną
      // transakcją (claimOrderTransition w panel.html), ten surowy zapis potrafił
      // cofnąć tę zmianę z powrotem na starą wersję (np. zaakceptowane → znowu
      // "Do akceptacji", z drugim SMS-em o przyjęciu). Zamówienia mają już własne,
      // bezpieczne kanały zapisu (transakcje w panel.html, set() po ID z index.html)
      // i nie mogą być duplikowane przez tę generyczną pętlę.
      // UWAGA (28.10.2026): 'menu', 'daily-dish' i 'kitchen-day' CELOWO NIE SĄ na tej
      // liście — zapisuje je bezpośrednio W() w panelu. Ta pętla odbijała do Firebase
      // każdą kopię odebraną z serwera (echo), a dwa otwarte panele przerzucały się
      // starymi wersjami: ceny "skakały" przez kilka minut, a nieaktualna kopia menu
      // z tabletu potrafiła cofnąć dostępność dań i "Danie dnia".
      // UWAGA (04.12.2026): 'delivery-zones' CELOWO NIE JEST na tej liście — ten sam
      // powód co menu: pętla potrafiła odesłać do bazy nieaktualną kopię stref
      // z jednego urządzenia. Strefy zapisuje wyłącznie W() w panelu
      // (saveZonesSettings), a panel odbiera je na żywo (nasłuch wyżej).
      // 'delivery-paused' też nie — zapis tylko przez W().
      var cfg_keys = ['menu-cats-order','promos','addons','params','packaging','zones','geo-api-key','cross','rewards','smsapi-token','smsapi-sender','sms-tpl-accepted','sms-tpl-ready','sms-tpl-delivering','sms-tpl-rejected','emailjs-key','emailjs-service','emailjs-template','hb_login_email'];
      var last = {};
      cfg_keys.forEach(function(k) { last[k] = localStorage.getItem(k); });

      // Klucze których NIE wolno nadpisać pustą wartością w Firebase
      var _protectedKeys = ['customers','menu','addons','params','cross','rewards','loyalty-history','coupons'];
      // Minimalna liczba elementów wymagana do zapisu dla kluczy tablicowych
      var _minItems = {'customers': 1, 'menu': 1};

      setInterval(function() {
        cfg_keys.forEach(function(k) {
          var now = localStorage.getItem(k);
          if (now !== null && now !== last[k]) {
            // Ochrona — nie nadpisuj Firebase pustą/małą tablicą
            if (_protectedKeys.indexOf(k) >= 0) {
              try {
                var parsed = JSON.parse(now);
                var minCount = _minItems[k] || 0;
                // Jeśli to tablica — sprawdź czy ma wystarczająco elementów
                if (Array.isArray(parsed) && parsed.length < minCount) {
                  console.warn('[FB] Blokada sync: ' + k + ' ma ' + parsed.length + ' elementów — za mało, pomijam');
                  return;
                }
                // Jeśli pusta tablica lub null — sprawdź ile jest w Firebase
                if (!parsed || (Array.isArray(parsed) && parsed.length === 0)) {
                  console.warn('[FB] Blokada sync: ' + k + ' jest pusty — nie nadpisuję Firebase');
                  return;
                }
              } catch(e) { return; }
            }
            last[k] = now;
            _localWriteTs[k] = Date.now();
            try { db.ref(k).set(JSON.parse(now)).catch(function(){}); } catch(e) {}
          }
        });
      }, 1000);

      console.log('[FB] Panel OK');
    }

    // ═══ KLIENT ═══
    if (isClient) {
      // Strona klienta NIE pobiera już kuponów, historii nagród ani tokenów
      // SMSAPI/EmailJS — kody sprawdza serwer (api/client.js), a tokeny są
      // potrzebne tylko w panelu. (Starych kopii z localStorage celowo nie
      // kasujemy: panel działa w tej samej domenie i korzysta z tych kluczy.)

      // Czytaj konfigurację z Firebase → aktualizuj UI
      var read_keys = {
        'menu':        function() { if(window.buildCatTabs) window.buildCatTabs(); if(window.buildMenu) window.buildMenu(); if(window.pruneStaleCart) window.pruneStaleCart(); },
        'menu-cats-order': function() { if(window.buildCatTabs) window.buildCatTabs(); if(window.buildMenu) window.buildMenu(); },
        'bistro-open':     null,
        'daily-dish':  function() { if(window.renderDaily) window.renderDaily(); },
        'kitchen-day': function() { if(window.renderKitchen) window.renderKitchen(); if(window.renderDailyDish) window.renderDailyDish(); if(window.renderDaily) window.renderDaily(); },
        'promos':      function() { if(window.renderAdminPromos) window.renderAdminPromos(); if(window.renderAdminTicker) window.renderAdminTicker(); },
        'addons':      null,
        'cross':       null,
        'params':      function() { if(window.buildMenu) window.buildMenu(); if(window.buildMenuContent) window.buildMenuContent(); },
        'packaging':   null,
        'rewards':     null,
        'zones':       null,
        'delivery-zones': function() { if(window.refreshZoneDisplay) window.refreshZoneDisplay(); },
        'delivery-paused': function() { if(window.refreshZoneDisplay) window.refreshZoneDisplay(); },
        'geo-api-key': null,
        'delivery-min-order': function() { if(window.renderCartSum) window.renderCartSum(); },
        'schedule':    function() { if(window.updateClock) window.updateClock(); },
        'holidays':    function() { if(window.updateClock) window.updateClock(); },
        'bistro-manual-override': function() { if(window.updateClock) window.updateClock(); }
      };

      // Jeśli PIERWSZY odczyt danego klucza (np. menu) przyjdzie pusty (chwilowy
      // zator sieci klienta, albo moment nakładający się z zapisem w panelu),
      // .on('value') odpali się PONOWNIE dopiero przy następnej faktycznej zmianie
      // danych w Firebase — dla menu to może być bardzo rzadkie (tylko gdy admin coś
      // zmieni w panelu). Do tego czasu strona zostaje cicho zawieszona (bez błędu
      // w konsoli), mimo że dane w bazie są tam cały czas i są poprawne. NIE
      // pokazujemy w tym czasie nic ze starej lokalnej kopii (localStorage) — to
      // mogłoby pokazać klientowi nieaktualne/wycofane dania. Zamiast tego, przy
      // pustym odczycie próbujemy ponownie kilka razy, ZAWSZE świeżym zapytaniem do
      // serwera (once, nigdy z lokalnego cache) — więc to nie zmienia niczego w
      // kwestii aktualności danych, tylko naprawia ciche zawieszenie na zawsze.
      // Świeże dane z Firebase trzymamy też w pamięci (window._fbData) — localStorage
      // ma limit ~5 MB, a Safari na iPhonie liczy znaki podwójnie (~2,5 mln znaków).
      // Menu ze zdjęciami base64 przekracza ten limit: setItem rzucał wyjątek, świeże
      // menu nigdy się nie zapisywało i klient z iPhone'a widział (i zamawiał) dania
      // ze starej kopii, nawet po odświeżeniu. Przy nieudanym zapisie usuwamy starą
      // kopię, żeby nic już z niej nie czytało.
      window._fbData = window._fbData || {};
      function storeKey(k, val) {
        window._fbData[k] = val;
        try {
          localStorage.setItem(k, JSON.stringify(val));
        } catch (e) {
          console.warn('[FB] Nie można zapisać ' + k + ' w localStorage (limit?):', e.message);
          try { localStorage.removeItem(k); } catch (_) {}
        }
      }

      function retryEmptyRead(k, attempt) {
        attempt = attempt || 1;
        if (attempt > 5) {
          console.warn('[FB] ' + k + ': puste po 5 próbach (15s), poddaję się do następnej realnej zmiany w Firebase');
          return;
        }
        setTimeout(function() {
          db.ref(k).once('value').then(function(snap) {
            var val = snap.val();
            if (!val) { retryEmptyRead(k, attempt + 1); return; }
            storeKey(k, val);
            if (read_keys[k]) read_keys[k]();
          }).catch(function() { retryEmptyRead(k, attempt + 1); });
        }, 3000);
      }

      Object.keys(read_keys).forEach(function(k) {
        db.ref(k).on('value', function(snap) {
          var val = snap.val();
          // bistro-manual-override może zasadnie być "null" (brak ręcznego
          // przełącznika, wróć do harmonogramu) — to musi się zapisać, w
          // przeciwieństwie do pozostałych kluczy, gdzie "null" zwykle oznacza
          // błąd/pustkę do zignorowania, a nie prawdziwą wartość
          // To samo dotyczy delivery-paused: false/null = dostawy działają (wznowienie
          // w panelu musi dotrzeć do klienta, a nie zostać zignorowane jako „pusty odczyt”)
          if (!val && k !== 'bistro-manual-override' && k !== 'delivery-paused') { retryEmptyRead(k); return; }
          storeKey(k, val);
          if (read_keys[k]) read_keys[k]();
        });
      });

      // Przechwytuj zapis zamówień → dodaj TYLKO nowe zamówienie (push, nie set)
      // set nadpisałby zmiany statusów zrobione przez panel
      var _lastSentOrderIds = new Set();
      // Udostępnij możliwość ręcznego oznaczenia zamówienia jako "już wysłane" —
      // używane przez placeOrder() w index.html TUŻ PRZED bezpośrednim db.ref('orders').push(),
      // żeby ewentualny późniejszy zapasowy zapis do localStorage (na wypadek błędu sieci,
      // gdy zapis do Firebase w rzeczywistości się udał, tylko obietnica strony klienta
      // zgłosiła błąd) nie wysłał TEGO SAMEGO zamówienia drugi raz jako duplikat.
      window._markOrderSent = function(id){ if(id) _lastSentOrderIds.add(id); };
      var _orig = localStorage.setItem.bind(localStorage);
      localStorage.setItem = function(key, value) {
        _orig(key, value);
        if (key === 'orders') {
          try {
            var arr = JSON.parse(value);
            if (!Array.isArray(arr)) return;
            // Wyślij tylko zamówienia których jeszcze nie wysłaliśmy
            arr.forEach(function(order) {
              if (!order || !order.id) return;
              if (_lastSentOrderIds.has(order.id)) return;
              _lastSentOrderIds.add(order.id);
              // set() na kluczu z ID zamówienia (nie push()) — idempotentne: nawet
              // jeśli ten zapis wystrzeli dwa razy, drugi nadpisze pierwszy tymi
              // samymi danymi, zamiast tworzyć zdublowany rekord
              var orderKey = String(order.id).replace('#','');
              db.ref('orders/'+orderKey).set(order).then(function() {
                console.log('[FB] Zamowienie wyslane (set):', order.id);
              }).catch(function(e) {
                console.warn('[FB] Blad zapisu:', e.message);
              });
            });
          } catch(e) {}
        }
      };

      console.log('[FB] Klient OK');
    }

    // ═══ APP ═══
    if (isApp) {
      // 'customers' celowo NIE — karta lojalnościowa w app.html pyta serwer
      // (api/client.js), zamiast pobierać do przeglądarki całą bazę klientów
      ['menu','daily-dish','promos'].forEach(function(k) {
        db.ref(k).on('value', function(snap) {
          var val = snap.val();
          if (val) localStorage.setItem(k, JSON.stringify(val));
        });
      });

      var _sentAppOrderIds = new Set();
      var _orig = localStorage.setItem.bind(localStorage);
      localStorage.setItem = function(key, value) {
        _orig(key, value);
        if (key === 'orders') {
          try {
            var arr = JSON.parse(value);
            if (!Array.isArray(arr)) return;
            arr.forEach(function(order) {
              if (!order || !order.id) return;
              if (_sentAppOrderIds.has(order.id)) return;
              _sentAppOrderIds.add(order.id);
              var orderKey = String(order.id).replace('#','');
              db.ref('orders/'+orderKey).set(order).catch(function(){});
            });
          } catch(e) {}
        }
      };

      console.log('[FB] App OK');
    }

    } // koniec startDataListeners()

    // Status połączenia (.info/connected to specjalna, wbudowana ścieżka Firebase,
    // zawsze dostępna niezależnie od reguł bezpieczeństwa — nie wymaga logowania)
    var _disconnectedSince = null;
    db.ref('.info/connected').on('value', function(snap) {
      var online = snap.val() === true;
      console.log('[FB]', online ? '🟢 Online' : '🔴 Offline', '-', isPanel?'PANEL':isApp?'APP':'KLIENT');
      if (isPanelPath) {
        if (!online) {
          if (!_disconnectedSince) _disconnectedSince = Date.now();
        } else {
          _disconnectedSince = null;
        }
      }
    });
    // Watchdog — jeśli panel siedzi bez połączenia z Firebase dłużej niż 90 sekund
    // (np. tablet po dłuższej przerwie, zerwane WiFi bez auto-reconnect), wymuś
    // ponowne połączenie. WCZEŚNIEJ robiliśmy to przez location.reload() — działało,
    // ale pełne przeładowanie strony czasem gubiło sesję logowania jako efekt uboczny
    // (stąd częste ekrany logowania). goOffline()+goOnline() to oficjalna metoda
    // Firebase na "wymuś reconnect" — naprawia połączenie, w ogóle nie dotykając
    // sesji logowania ani stanu strony.
    if (isPanelPath) {
      var _lastReconnectAttempt = 0;
      setInterval(function(){
        if (_disconnectedSince && (Date.now() - _disconnectedSince > 90000) && (Date.now() - _lastReconnectAttempt > 90000)) {
          console.warn('[FB] Brak połączenia od ponad 90s — wymuszam reconnect (bez przeładowania strony)');
          _lastReconnectAttempt = Date.now();
          try {
            db.goOffline();
            setTimeout(function(){ db.goOnline(); }, 800);
          } catch(e) {}
        }
      }, 15000);
    }

  }
})();
