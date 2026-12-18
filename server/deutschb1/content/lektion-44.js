// Lektion 07b (id 44) · Plusquamperfekt — die Vorvergangenheit
//
// Añadida después de cerrar el temario de 43: se muestra entre la 07
// (Präteritum) y la 08, pero conserva un id propio (44) para no renumerar
// las demás — el avance de los alumnos se guarda por id de lección.

export default {
  spec: ['Bloque 1', 'Grammatik & Struktur', 'Niveau B1', 'Prüfungsrelevanz: Lesen · Schreiben · Sprechen'],
  h1: 'Plusquamperfekt — die Vorvergangenheit',
  lead: 'Zwei Dinge sind in der Vergangenheit passiert — aber eins **davor**. Dafür brauchst du **hatte** oder **war** + Partizip II. ~~El pasado del pasado: «había comido», «había llegado».~~',

  content: [
    // ── Lernziele ─────────────────────────────────────────────────
    {
      type: 'lernziele',
      eyebrow: 'Lernziele',
      items: [
        'das Plusquamperfekt mit *hatte* oder *war* + Partizip II bilden',
        'erkennen, welche Handlung zuerst passiert ist',
        'Sätze mit *nachdem* richtig bauen (Plusquamperfekt + Präteritum)',
        'das Plusquamperfekt in Lesetexten verstehen',
      ],
    },

    { type: 'rule' },

    // ── Kernwortschatz ────────────────────────────────────────────
    {
      type: 'wortschatz',
      eyebrow: 'Kernwortschatz — Wörter für die Reihenfolge',
      items: [
        { wort: 'nachdem', kollokation: 'nachdem ich gegessen hatte', es: 'después de (que)' },
        { wort: 'bevor', kollokation: 'bevor ich nach Deutschland kam', es: 'antes de (que)' },
        { wort: 'vorher', kollokation: 'Vorher hatte ich in Madrid gelebt.', es: 'antes, anteriormente' },
        { wort: 'zuvor', kollokation: 'ein Jahr zuvor', es: 'antes, previamente' },
        { wort: 'schon', kollokation: 'Der Zug war schon abgefahren.', es: 'ya' },
        { wort: 'bereits', kollokation: 'Sie hatte bereits bezahlt.', es: 'ya (más formal)' },
        { wort: 'noch nie', kollokation: 'Das hatte ich noch nie gesehen.', es: 'nunca (hasta entonces)' },
        { wort: 'gerade', kollokation: 'Ich war gerade eingeschlafen.', es: 'justo, en ese momento' },
        { wort: 'kaum', kollokation: 'Kaum hatte ich angefangen, klingelte das Telefon.', es: 'apenas' },
        { wort: 'die Reihenfolge, -n', kollokation: 'die richtige Reihenfolge', es: 'el orden, la secuencia' },
        { wort: 'die Vorvergangenheit', kollokation: 'in der Vorvergangenheit erzählen', es: 'el pasado anterior (pluscuamperfecto)' },
        { wort: 'verpassen', kollokation: 'den Bus verpassen', es: 'perder (un transporte, una ocasión)' },
      ],
    },

    { type: 'rule' },

    // ── Erklärung ─────────────────────────────────────────────────
    {
      type: 'steps',
      eyebrow: 'Erklärung — drei Schritte',
      steps: [
        {
          badge: 'Wann?',
          titel: 'Eine Handlung liegt vor einer anderen',
          text: 'Du erzählst etwas in der Vergangenheit (Präteritum oder Perfekt). Dann gehst du noch einen Schritt __zurück__: Was war __davor__ schon passiert? Das steht im Plusquamperfekt.\n__Ich kam zum Bahnhof. Der Zug **war** schon **abgefahren**.__ ~~Primero se fue el tren, después llegué yo.~~',
        },
        {
          badge: 'Wie?',
          titel: 'hatte / war + Partizip II',
          text: 'Du kennst das Perfekt: *Ich **habe** gegessen. Ich **bin** gegangen.* Für das Plusquamperfekt setzt du nur das Hilfsverb ins Präteritum: **habe → hatte**, **bin → war**. Das Partizip bleibt gleich.\n__Ich **hatte** gegessen. Ich **war** gegangen.__ ~~Igual que en español: he comido → había comido.~~',
        },
        {
          badge: 'haben / sein',
          titel: 'Dieselbe Regel wie im Perfekt',
          text: 'Verben mit *sein* im Perfekt haben auch im Plusquamperfekt *sein*: Bewegung von A nach B (*gehen, fahren, kommen*), Veränderung (*einschlafen, aufstehen, werden*) und *sein, bleiben, passieren*. Alle anderen: *haben*.\n__Sie **war** früh **aufgestanden**, weil sie viel zu tun **hatte**.__',
        },
      ],
    },
    {
      type: 'tabelle',
      eyebrow: 'Erklärung — die Formen',
      kopf: ['Person', 'mit haben', 'mit sein'],
      zeilen: [
        ['ich', 'hatte gegessen', 'war gegangen'],
        ['du', 'hattest gegessen', 'warst gegangen'],
        ['er / sie / es', 'hatte gegessen', 'war gegangen'],
        ['wir', 'hatten gegessen', 'waren gegangen'],
        ['ihr', 'hattet gegessen', 'wart gegangen'],
        ['sie / Sie', 'hatten gegessen', 'waren gegangen'],
      ],
    },
    {
      type: 'vergleich',
      titel: 'Perfekt → Plusquamperfekt: nur das Hilfsverb ändert sich',
      zeilen: [
        { satz: 'Ich habe den Schlüssel vergessen.', label: 'Perfekt — he olvidado / olvidé' },
        { satz: 'Ich hatte den Schlüssel vergessen.', label: 'Plusquamperfekt — había olvidado' },
        { satz: 'Sie ist nach Hause gefahren.', label: 'Perfekt — se ha ido / se fue' },
        { satz: 'Sie war nach Hause gefahren.', label: 'Plusquamperfekt — se había ido' },
      ],
    },
    {
      type: 'steps',
      eyebrow: 'Erklärung — nachdem',
      steps: [
        {
          badge: 'nachdem',
          titel: 'Plusquamperfekt im Nebensatz, Präteritum im Hauptsatz',
          text: 'Nach *nachdem* steht die Handlung, die __zuerst__ passiert ist — also eine Zeit weiter zurück. Erzählst du in der Vergangenheit, heißt das: *nachdem* + **Plusquamperfekt**, Hauptsatz im **Präteritum** (oder Perfekt).\n__**Nachdem** ich **gegessen hatte**, **ging** ich spazieren.__ ~~Después de comer / después de que había comido, fui a pasear.~~',
        },
        {
          badge: 'Verb ans Ende',
          titel: 'Die Wortstellung',
          text: '*Nachdem* leitet einen Nebensatz ein: Das Hilfsverb (*hatte / war*) steht ganz am Ende, __nach__ dem Partizip. Beginnt der Satz mit dem Nebensatz, kommt danach sofort das Verb des Hauptsatzes.\n__Nachdem wir **angekommen waren**, **riefen** wir unsere Eltern an.__',
        },
        {
          badge: 'Achtung',
          titel: 'Im Deutschen immer ein ganzer Satz',
          text: '~~En español dices «después de comer», con infinitivo.~~ Im Deutschen geht das nicht: *nachdem* braucht ein Subjekt und ein Verb. ~~Si quieres algo corto, usa~~ *nach* + Nomen: __**Nach dem Essen** ging ich spazieren.__',
        },
      ],
    },
    {
      type: 'prose',
      card: true,
      absaetze: [
        '**Der typische Fehler:** ~~Usar el Plusquamperfekt para todo lo que queda lejos en el tiempo.~~ Es hat nichts mit „lange her“ zu tun, sondern nur mit der **Reihenfolge**. __Vor zehn Jahren **bin** ich nach Berlin **gezogen**.__ Das ist Perfekt — es gibt keine zweite Handlung. Erst mit einer zweiten wird es Plusquamperfekt: __Als ich nach Berlin zog, **hatte** ich schon ein Jahr Deutsch **gelernt**.__',
      ],
    },

    { type: 'rule' },

    // ── Beispiele ─────────────────────────────────────────────────
    {
      type: 'beispiele',
      eyebrow: 'Beispiele',
      kicker: 'Zwei Sätze',
      titel: 'Was war schon passiert?',
      items: [
        { text: 'Ich wollte bezahlen, aber ich **hatte** mein Portemonnaie zu Hause **vergessen**.', gl: '— primero olvidé, después quise pagar' },
        { text: 'Als wir ins Kino kamen, **hatte** der Film schon **angefangen**.', gl: '— als + Präteritum · había empezado' },
        { text: 'Er war müde, weil er die ganze Nacht nicht **geschlafen hatte**.', gl: '— weil: el auxiliar al final' },
        { text: 'Die Gäste **waren** schon **gegangen**, als ich nach Hause kam.', gl: '— gehen → con sein' },
        { text: 'Bevor ich nach Deutschland kam, **hatte** ich noch nie Schnee **gesehen**.', gl: '— noch nie = nunca hasta entonces' },
      ],
    },
    {
      type: 'beispiele',
      kicker: 'nachdem',
      titel: 'Zuerst das eine, dann das andere',
      items: [
        { text: '**Nachdem** ich die Prüfung **bestanden hatte**, feierte ich mit meinen Freunden.', gl: '— aprobar → celebrar' },
        { text: '**Nachdem** sie in Köln **angekommen war**, suchte sie ein Hotel.', gl: '— ankommen → con sein' },
        { text: '**Nachdem** wir den Vertrag **unterschrieben hatten**, bekamen wir die Schlüssel.', gl: '— firmar → recibir las llaves' },
        { text: 'Ich rief meine Mutter an, **nachdem** ich die Nachricht **gelesen hatte**.', gl: '— el Nebensatz también puede ir detrás' },
        { text: '**Nachdem** er zehn Jahre in Wien **gelebt hatte**, zog er zurück nach Peru.', gl: '— una etapa cerrada antes de otra' },
      ],
    },
    {
      type: 'vergleich',
      titel: 'Dieselbe Geschichte — drei Zeiten',
      zeilen: [
        { satz: 'Um acht Uhr kam ich im Büro an.', label: 'Präteritum — der Zeitpunkt der Erzählung' },
        { satz: 'Meine Kollegin hatte schon Kaffee gekocht.', label: 'Plusquamperfekt — das war davor' },
        { satz: 'Jetzt arbeiten wir zusammen am Projekt.', label: 'Präsens — das ist heute' },
      ],
    },

    { type: 'rule' },

    // ── Mehr Beispiele ────────────────────────────────────────────
    {
      type: 'beispiele',
      eyebrow: 'Mehr Beispiele',
      titel: 'Im Alltag',
      items: [
        { text: 'Ich konnte die Tür nicht öffnen, weil ich den Schlüssel **verloren hatte**.', gl: '— verlieren → verloren' },
        { text: 'Der Bus **war** gerade **abgefahren**, deshalb musste ich zwanzig Minuten warten.', gl: '— gerade = justo' },
        { text: 'Sie kannte die Stadt gut, denn sie **hatte** dort **studiert**.', gl: '— denn: orden normal' },
        { text: 'Wir **hatten** den Tisch nicht **reserviert**, also bekamen wir keinen Platz.', gl: '— negación con nicht' },
        { text: '**Hattest** du vorher schon einmal in einem Restaurant **gearbeitet**?', gl: '— pregunta: auxiliar en primera posición' },
        { text: 'Kaum **war** ich **eingeschlafen**, klingelte das Telefon.', gl: '— kaum = apenas' },
      ],
    },
    {
      type: 'modell',
      eyebrow: 'Modelltext — ein schlechter Morgen',
      thema: 'Der Tag, an dem alles schiefging',
      woerter: '84 Wörter',
      absaetze: [
        'Letzten Montag kam ich zu spät zur Arbeit. Ich **hatte** am Abend vorher lange **gearbeitet** und den Wecker nicht **gestellt**. Als ich aufwachte, war es schon halb neun.',
        'Ich lief zur Haltestelle, aber der Bus **war** gerade **abgefahren**. **Nachdem** ich zwanzig Minuten **gewartet hatte**, nahm ich ein Taxi. Im Büro merkte ich, dass ich meinen Laptop zu Hause **vergessen hatte**.',
        'Meine Chefin war zum Glück nicht böse: Sie **hatte** die Besprechung schon auf den Nachmittag **verschoben**.',
      ],
    },

    { type: 'rule' },

    // ── Prüfungsbezug ─────────────────────────────────────────────
    {
      type: 'pruefungsaufgabe',
      eyebrow: 'Prüfungsbezug',
      modul: 'Lesen · Teil 1 (Blog)',
      titel: 'Richtig oder falsch?',
      anweisung: 'In Blogs und E-Mails zeigt dir das Plusquamperfekt, was zuerst passiert ist. Lies den Text und entscheide:',
      absaetze: [
        '„Im Sommer besuchte ich meine Freundin Carla in Freiburg. Nachdem ich am Bahnhof angekommen war, rief ich sie an — aber sie antwortete nicht. Sie hatte ihr Handy im Büro vergessen. Zum Glück hatte sie mir vorher ihre Adresse geschickt, und so fand ich die Wohnung allein.“',
      ],
      optionen: [
        '(1) Die Autorin rief Carla schon vor der Ankunft in Freiburg an.',
        '(2) Carla hatte die Adresse vor dem Besuch geschickt.',
      ],
      loesungLabel: 'Lösung',
      loesungen: [
        '(1) **Falsch** — „**Nachdem** ich am Bahnhof **angekommen war**, rief ich sie an.“ ~~Primero llegó, después llamó.~~',
        '(2) **Richtig** — „Zum Glück **hatte** sie mir **vorher** ihre Adresse **geschickt**.“',
      ],
    },
    {
      type: 'tipp',
      label: 'Prüfungstipp',
      text: 'Im **Schreiben Teil 1** und im **Sprechen Teil 2** reicht **ein** guter Satz mit *nachdem* oder *weil … hatte*, um zu zeigen, dass du die Vorvergangenheit beherrschst: __„Ich konnte leider nicht kommen, weil ich den Termin **vergessen hatte**.“__ Mehr brauchst du nicht — erzähl den Rest im Perfekt.',
    },

    { type: 'rule' },

    // ── Abschluss ─────────────────────────────────────────────────
    {
      type: 'tabelle',
      eyebrow: 'Zusammenfassung',
      kopf: ['Was?', 'Wie?'],
      zeilen: [
        ['Bedeutung', 'etwas war schon vorbei, bevor etwas anderes in der Vergangenheit passierte'],
        ['Form', 'hatte / war (Präteritum) + Partizip II'],
        ['haben oder sein?', 'wie im Perfekt (Lektion 6): Bewegung und Veränderung → sein'],
        ['nachdem', 'Nebensatz im Plusquamperfekt, Hauptsatz im Präteritum; Hilfsverb am Ende'],
        ['kurze Alternative', 'nach + Dativ: nach dem Essen, nach der Arbeit'],
      ],
    },
    {
      type: 'selbstcheck',
      eyebrow: 'Selbstcheck',
      items: [
        'Ich bilde das Plusquamperfekt mit *hatte* oder *war* + Partizip II.',
        'Ich weiß, welche Verben *war* brauchen.',
        'Nach *nachdem* benutze ich Plusquamperfekt und stelle das Hilfsverb ans Ende.',
        'In einem Text erkenne ich, welche Handlung zuerst passiert ist.',
      ],
    },
    {
      type: 'ausblick',
      eyebrow: 'Ausblick',
      text: 'Von der Zeit zurück in den Raum: *Ich **war** im Kino* — aber *ich gehe **ins** Kino*? Neun Präpositionen wechseln je nach Frage (**Wo?** oder **Wohin?**) zwischen Dativ und Akkusativ. Die **Wechselpräpositionen** sind das Thema der nächsten Lektion.',
    },
  ],
}
