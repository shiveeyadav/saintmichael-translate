// Languages: speech-to-text code (Google), text-to-speech voice (AWS Polly neural via Telnyx) and the
// fixed prompts the system says on the call.
const LANGS = {
  en: { code: 'en', name: 'English', self: 'English', stt: 'en-GB', tts: 'en-GB', voice: 'Polly.Amy-Neural', menu: n => `For English, press ${n}.` },
  pt: { code: 'pt', name: 'Portuguese (Portugal)', self: 'Português', stt: 'pt-PT', tts: 'pt-PT', voice: 'Polly.Ines-Neural', menu: n => `Para português, prima ${n}.` },
  es: { code: 'es', name: 'Spanish', self: 'Español', stt: 'es-ES', tts: 'es-ES', voice: 'Polly.Lucia-Neural', menu: n => `Para español, pulse ${n}.` },
  fr: { code: 'fr', name: 'French', self: 'Français', stt: 'fr-FR', tts: 'fr-FR', voice: 'Polly.Lea-Neural', menu: n => `Pour le français, appuyez sur ${n}.` },
  de: { code: 'de', name: 'German', self: 'Deutsch', stt: 'de-DE', tts: 'de-DE', voice: 'Polly.Vicki-Neural', menu: n => `Für Deutsch, drücken Sie ${n}.` },
  it: { code: 'it', name: 'Italian', self: 'Italiano', stt: 'it-IT', tts: 'it-IT', voice: 'Polly.Bianca-Neural', menu: n => `Per l'italiano, premi ${n}.` },
  hi: { code: 'hi', name: 'Hindi', self: 'हिन्दी', stt: 'hi-IN', tts: 'hi-IN', voice: 'Polly.Kajal-Neural', menu: n => `हिंदी के लिए ${n} दबाएं।` },
};
const MENU_ORDER = ['en', 'pt', 'es', 'fr', 'de', 'it', 'hi'];

const P = {
  en: {
    askNumber: 'Please type the phone number you want to call, starting with the country code, then press the hash key.',
    askTheirLang: 'Which language does the other person speak?',
    connecting: 'Connecting your call now. Please wait.',
    intro: 'Hello. You are receiving a call with live translation. Speak normally and pause after each sentence; you will hear the translation in your language.',
    live: 'You are connected. Speak normally and pause after each sentence.',
    failed: 'Sorry, we could not connect the call.',
    otherLeft: 'The other person has hung up. Goodbye.',
    timeUp: 'The time limit for this call has been reached. Goodbye.',
    bye: 'We did not receive any input. Goodbye.',
  },
  pt: {
    askNumber: 'Marque o número para onde quer ligar, começando pelo indicativo do país, e depois prima cardinal.',
    askTheirLang: 'Que língua fala a outra pessoa?',
    connecting: 'A ligar a sua chamada. Por favor aguarde.',
    intro: 'Olá. Está a receber uma chamada com tradução em tempo real. Fale normalmente e faça uma pausa depois de cada frase; vai ouvir a tradução em português.',
    live: 'Está ligado. Fale normalmente e faça uma pausa depois de cada frase.',
    failed: 'Lamentamos, não foi possível ligar a chamada.',
    otherLeft: 'A outra pessoa desligou. Adeus.',
    timeUp: 'O tempo limite desta chamada terminou. Adeus.',
    bye: 'Não recebemos nenhuma resposta. Adeus.',
  },
  es: {
    askNumber: 'Marque el número al que quiere llamar, empezando por el código del país, y luego pulse almohadilla.',
    askTheirLang: '¿Qué idioma habla la otra persona?',
    connecting: 'Conectando su llamada. Por favor espere.',
    intro: 'Hola. Está recibiendo una llamada con traducción en tiempo real. Hable con normalidad y haga una pausa después de cada frase; oirá la traducción en español.',
    live: 'Está conectado. Hable con normalidad y haga una pausa después de cada frase.',
    failed: 'Lo sentimos, no pudimos conectar la llamada.',
    otherLeft: 'La otra persona ha colgado. Adiós.',
    timeUp: 'Se ha alcanzado el tiempo máximo de esta llamada. Adiós.',
    bye: 'No hemos recibido ninguna respuesta. Adiós.',
  },
  fr: {
    askNumber: "Composez le numéro que vous souhaitez appeler, en commençant par l'indicatif du pays, puis appuyez sur dièse.",
    askTheirLang: "Quelle langue parle l'autre personne ?",
    connecting: 'Nous connectons votre appel. Veuillez patienter.',
    intro: "Bonjour. Vous recevez un appel avec traduction en direct. Parlez normalement et faites une pause après chaque phrase ; vous entendrez la traduction en français.",
    live: 'Vous êtes connecté. Parlez normalement et faites une pause après chaque phrase.',
    failed: "Désolé, nous n'avons pas pu connecter l'appel.",
    otherLeft: "L'autre personne a raccroché. Au revoir.",
    timeUp: "La durée maximale de cet appel est atteinte. Au revoir.",
    bye: "Nous n'avons reçu aucune réponse. Au revoir.",
  },
  de: {
    askNumber: 'Bitte geben Sie die Nummer mit Ländervorwahl ein und drücken Sie dann die Rautetaste.',
    askTheirLang: 'Welche Sprache spricht die andere Person?',
    connecting: 'Ihr Anruf wird verbunden. Bitte warten Sie.',
    intro: 'Hallo. Sie erhalten einen Anruf mit Live-Übersetzung. Sprechen Sie normal und machen Sie nach jedem Satz eine Pause; Sie hören die Übersetzung auf Deutsch.',
    live: 'Sie sind verbunden. Sprechen Sie normal und machen Sie nach jedem Satz eine Pause.',
    failed: 'Leider konnte der Anruf nicht verbunden werden.',
    otherLeft: 'Die andere Person hat aufgelegt. Auf Wiederhören.',
    timeUp: 'Die maximale Gesprächsdauer ist erreicht. Auf Wiederhören.',
    bye: 'Wir haben keine Eingabe erhalten. Auf Wiederhören.',
  },
  it: {
    askNumber: 'Digita il numero che vuoi chiamare, iniziando dal prefisso internazionale, poi premi cancelletto.',
    askTheirLang: "Che lingua parla l'altra persona?",
    connecting: 'Stiamo collegando la chiamata. Attendi.',
    intro: "Ciao. Stai ricevendo una chiamata con traduzione in tempo reale. Parla normalmente e fai una pausa dopo ogni frase; sentirai la traduzione in italiano.",
    live: 'Sei collegato. Parla normalmente e fai una pausa dopo ogni frase.',
    failed: 'Spiacenti, non è stato possibile collegare la chiamata.',
    otherLeft: "L'altra persona ha riagganciato. Arrivederci.",
    timeUp: 'È stato raggiunto il tempo massimo della chiamata. Arrivederci.',
    bye: 'Non abbiamo ricevuto alcuna risposta. Arrivederci.',
  },
  hi: {
    askNumber: 'जिस नंबर पर कॉल करना है, उसे देश के कोड के साथ डायल करें, फिर हैश दबाएं।',
    askTheirLang: 'दूसरा व्यक्ति कौन सी भाषा बोलता है?',
    connecting: 'आपकी कॉल जोड़ी जा रही है। कृपया प्रतीक्षा करें।',
    intro: 'नमस्ते। आपको लाइव अनुवाद वाली कॉल आ रही है। सामान्य रूप से बोलें और हर वाक्य के बाद रुकें; आपको हिंदी में अनुवाद सुनाई देगा।',
    live: 'आप जुड़ गए हैं। सामान्य रूप से बोलें और हर वाक्य के बाद रुकें।',
    failed: 'क्षमा करें, कॉल नहीं जुड़ सकी।',
    otherLeft: 'दूसरे व्यक्ति ने कॉल काट दी। धन्यवाद।',
    timeUp: 'इस कॉल की समय सीमा पूरी हो गई। धन्यवाद।',
    bye: 'कोई जवाब नहीं मिला। धन्यवाद।',
  },
};

function t(lang, key) { return (P[lang] && P[lang][key]) || P.en[key]; }

module.exports = { LANGS, MENU_ORDER, t };
