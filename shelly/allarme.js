// ALLARME TEMPERATURA - gira dentro ogni Shelly 1 Gen3 con Shelly Plus Add-on.
// Gli allarmi partono da qui, quindi non dipendono dai ritardi di GitHub.
// Compilare solo questo blocco, direttamente sul dispositivo.
// NON caricare su GitHub una copia compilata: contiene indirizzi riservati.
let C = {
  locale: "serra-tulsi",       // id del locale, come in config.json
  sonde: [100, 101],           // numeri delle sonde collegate (una sola: [100])
  ntfy: "",                    // nome segreto del canale ntfy
  controllo: "",               // indirizzo Healthchecks: https://hc-ping.com/...
  config: "",                  // https://raw.githubusercontent.com/UTENTE/REPO/main/docs/config.json
  // Soglie di partenza, usate finche' non viene letto config.json
  soglie: { nome: "Serra Tulsi", min: 10, preavviso: 2, max: 40, ripeti: 15, urgente: true },
  // Solo sul dispositivo di Casa Comune: avvia puntuale la raccolta dati
  github: "",                  // https://api.github.com/repos/UTENTE/REPO/actions/workflows/raccogli.yml/dispatches
  tokenGithub: ""              // token limitato a quel repository, permesso "Actions: write"
};

let ISTERESI = 0.5;     // gradi di margine prima di dichiarare il rientro
let CONFERME = 3;       // letture consecutive (minuti) prima di allarmare
let GUASTO_DOPO = 5;    // minuti senza letture prima di segnalare la sonda

let S = C.soglie;
let minuto = 0;
let livello = 0;        // 0 regolare, 1 preavviso, 2 allarme
let conferme = 0;
let ultimoAvviso = 0;   // minuto dell'ultimo allarme di temperatura
let senzaLettura = 0;
let parziale = 0;
let avvisoGuasto = -1;  // minuto dell'ultimo avviso di sonda guasta, -1 = nessuno
let avvisoParziale = false;
let coda = { temp: null, sonda: null };
let inCorso = false;
let inviiFalliti = 0;

function leggi() {
  let r = { min: null, max: null, guaste: 0 };
  for (let i = 0; i < C.sonde.length; i++) {
    let st = Shelly.getComponentStatus("temperature", C.sonde[i]);
    let t = st ? st.tC : null;
    // 85 gradi e' il valore che la sonda DS18B20 restituisce quando non ha misurato
    if (typeof t !== "number" || t < -50 || t >= 85) { r.guaste++; continue; }
    if (r.min === null || t < r.min) r.min = t;
    if (r.max === null || t > r.max) r.max = t;
  }
  return r;
}

function livelloPer(r, margine) {
  if (r.min < S.min + margine) return 2;
  if (typeof S.max === "number" && r.max > S.max - margine) return 2;
  if (S.preavviso > 0 && r.min < S.min + S.preavviso + margine) return 1;
  return 0;
}

function messaggio(titolo, testo, priorita, tag) {
  return { topic: C.ntfy, title: titolo, message: testo, priority: priorita, tags: [tag] };
}

function gradi(t) { return t.toFixed(1) + " °C"; }

function avvisaTemperatura(r) {
  ultimoAvviso = minuto;
  let p = S.urgente ? 5 : 3; // 5 = suona con insistenza, 3 = notifica normale
  if (livello === 2) {
    let caldo = r.min >= S.min + ISTERESI && typeof S.max === "number";
    coda.temp = caldo
      ? messaggio("ALLARME CALDO: " + S.nome, "Temperatura " + gradi(r.max) + ", massimo " + gradi(S.max), p, "rotating_light")
      : messaggio("ALLARME FREDDO: " + S.nome, "Temperatura " + gradi(r.min) + ", minimo " + gradi(S.min), p, "rotating_light");
  } else if (livello === 1) {
    coda.temp = messaggio("Attenzione: " + S.nome, "Temperatura " + gradi(r.min) + ", vicina al minimo di " + gradi(S.min), 4, "warning");
  } else {
    coda.temp = messaggio("Rientrato: " + S.nome, "Temperatura " + gradi(r.min), 3, "white_check_mark");
  }
}

function valutaTemperatura(r) {
  let sale = livelloPer(r, 0);
  if (sale > livello) {
    conferme++;
    if (conferme >= CONFERME) { livello = sale; conferme = 0; avvisaTemperatura(r); }
    return;
  }
  conferme = 0;
  let scende = livelloPer(r, ISTERESI);
  if (scende < livello) { livello = scende; avvisaTemperatura(r); return; }
  if (livello === 2 && minuto - ultimoAvviso >= S.ripeti) avvisaTemperatura(r);
}

function valutaSonde(r) {
  if (r.min === null) {
    senzaLettura++;
    if (senzaLettura >= GUASTO_DOPO && (avvisoGuasto < 0 || minuto - avvisoGuasto >= 60)) {
      avvisoGuasto = minuto;
      coda.sonda = messaggio("SONDA GUASTA: " + S.nome, "Nessuna temperatura: il locale non e' protetto", 5, "sos");
    }
    return;
  }
  senzaLettura = 0;
  if (avvisoGuasto >= 0) {
    avvisoGuasto = -1;
    coda.sonda = messaggio("Sonda ripristinata: " + S.nome, "Temperatura " + gradi(r.min), 3, "white_check_mark");
  }
  parziale = r.guaste > 0 ? parziale + 1 : 0;
  if (parziale === 0) avvisoParziale = false;
  if (parziale >= GUASTO_DOPO && !avvisoParziale) {
    avvisoParziale = true;
    coda.sonda = messaggio("Una sonda non risponde: " + S.nome, "L'altra funziona ancora: " + gradi(r.min), 4, "warning");
  }
}

// Un messaggio resta in coda finche' ntfy non conferma: se la rete cade, si ritenta ogni minuto.
function invia() {
  if (inCorso || !C.ntfy) return;
  let chi = coda.temp ? "temp" : (coda.sonda ? "sonda" : null);
  if (!chi) return;
  let m = coda[chi];
  inCorso = true;
  Shelly.call("HTTP.POST", { url: "https://ntfy.sh/", body: JSON.stringify(m), timeout: 15 }, function (res, err) {
    inCorso = false;
    if (err === 0 && res && res.code === 200) {
      inviiFalliti = 0;
      if (coda[chi] === m) coda[chi] = null;
      invia();
    } else {
      inviiFalliti++;
      print("Invio notifica non riuscito, ritento", err);
    }
  });
}

// Segnale di vita: se smette (blackout, rete, dispositivo rotto) Healthchecks avvisa da fuori.
// Con "/fail" l'allarme viaggia anche su questa seconda strada.
function segnaleDiVita() {
  if (!C.controllo) return;
  let male = (livello === 2 && S.urgente) || avvisoGuasto >= 0 || inviiFalliti >= 3;
  Shelly.call("HTTP.GET", { url: C.controllo + (male ? "/fail" : ""), timeout: 15 });
}

function applica(x) {
  if (!x || typeof x.min !== "number") return false;
  S = {
    nome: typeof x.nome === "string" ? x.nome : S.nome,
    min: x.min,
    preavviso: typeof x.preavviso === "number" ? x.preavviso : 0,
    max: typeof x.max === "number" ? x.max : null,
    ripeti: typeof x.ripeti === "number" && x.ripeti >= 5 ? x.ripeti : 60,
    urgente: x.urgente !== false
  };
  return true;
}

function aggiornaSoglie() {
  if (!C.config) return;
  Shelly.call("HTTP.GET", { url: C.config, timeout: 15 }, function (res, err) {
    if (err !== 0 || !res || res.code !== 200) return;
    try {
      let l = JSON.parse(res.body).locali;
      for (let i = 0; i < l.length; i++) {
        if (l[i].id !== C.locale) continue;
        let prima = JSON.stringify(S);
        if (applica(l[i]) && JSON.stringify(S) !== prima) {
          Shelly.call("KVS.Set", { key: "soglie", value: JSON.stringify(S) });
        }
      }
    } catch (e) { print("config.json non valido, tengo le soglie attuali"); }
  });
}

function svegliaRaccolta() {
  if (!C.github || !C.tokenGithub) return;
  Shelly.call("HTTP.Request", {
    method: "POST", url: C.github, body: "{\"ref\":\"main\"}", timeout: 15,
    headers: { "Authorization": "Bearer " + C.tokenGithub, "Accept": "application/vnd.github+json" }
  });
}

function ogniMinuto() {
  minuto++;
  let r = leggi();
  valutaSonde(r);
  if (r.min !== null) valutaTemperatura(r);
  invia();
  if (minuto % 5 === 1) segnaleDiVita();
  if (minuto % 15 === 2) aggiornaSoglie();
  if (minuto % 15 === 3) svegliaRaccolta();
}

// All'avvio recupera le ultime soglie note, valide anche senza internet.
Shelly.call("KVS.Get", { key: "soglie" }, function (res, err) {
  if (err === 0 && res) {
    try { applica(JSON.parse(res.value)); } catch (e) { print("Soglie salvate non valide"); }
  }
  Timer.set(60000, true, ogniMinuto);
});
