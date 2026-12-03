import { describe, test, expect } from 'vitest';
import es from './es';
import ca from './ca';
import en from './en';

// The legal text is per-language content, not i18n keys — this is its parity
// guard, the analogue of i18nParity for `src/legal/`. `en` is the reference,
// as it is everywhere else in this repo.
//
// It checks structure, never wording: wording is exactly what a translation is
// allowed to change. What a translation must NOT change is how many sections a
// reader gets, in what order, and whether each one actually says something.
// Counting `# ` lines cannot see the failure that matters — a translation that
// keeps all five headings and empties one body reads as a complete document and
// still leaves that language's reader without a privacy notice.

const LANGS = { es, ca, en };
const CODES = Object.keys(LANGS);

/** A section is a `# ` heading plus everything up to the next one. */
function sections(text) {
  const out = [];
  for (const line of text.split('\n')) {
    if (line.startsWith('# ')) out.push({ heading: line.slice(2).trim(), body: '' });
    else if (out.length) out[out.length - 1].body += `${line}\n`;
  }
  return out.map((s) => ({ ...s, prose: s.body.replace(/\s+/g, ' ').trim() }));
}

describe('legal content parity', () => {
  const reference = sections(en);

  test('the reference text is a document, not a stub', () => {
    // Commitment, operator identity, privacy, terms, self-hosting — the five
    // the standalone ships. A sixth is fine; four means one went missing.
    expect(reference.length).toBeGreaterThanOrEqual(5);
  });

  test.each(CODES)('%s ships every section the reference does', (lang) => {
    const got = sections(LANGS[lang]).map((s) => s.heading);
    expect(got, `${lang} has ${got.length} sections, en has ${reference.length}`).toHaveLength(
      reference.length
    );
  });

  test.each(CODES)('%s gives every section a body, not just a heading', (lang) => {
    for (const [i, section] of sections(LANGS[lang]).entries()) {
      expect(section.heading, `${lang} section ${i + 1} has an empty heading`).not.toBe('');
      expect(
        section.prose.length,
        `${lang} section ${i + 1} ("${section.heading}") has no body — a reader of this ` +
          'language would get the heading and nothing under it'
      ).toBeGreaterThan(40);
    }
  });

  // Sections are matched by position, so a reordered translation would file its
  // privacy text where another language keeps its terms. Length is the only
  // cross-language comparison possible without comparing wording: these are
  // translations of one text, so the n-th section must be recognisably the same
  // section. The band is deliberately wide — it catches a swap or a gutting,
  // not the ordinary elasticity of translation.
  test.each(CODES.filter((c) => c !== 'en'))('%s keeps the sections in the same order', (lang) => {
    for (const [i, section] of sections(LANGS[lang]).entries()) {
      const ratio = section.prose.length / reference[i].prose.length;
      expect(
        ratio,
        `${lang} section ${i + 1} ("${section.heading}") is ${ratio.toFixed(1)}× the length of ` +
          `en's "${reference[i].heading}" — a section is missing, gutted, or out of order`
      ).toBeGreaterThan(1 / 3);
      expect(ratio).toBeLessThan(3);
    }
  });

  // The /legal page is one of two places the app names its own licence to a
  // reader (the other is the login page). A partial relicensing that updated
  // one language and not another would leave that language's reader looking at
  // a licence OIUEEI no longer uses — so every language must name EUPL-1.2 and
  // none may still carry the retired BSL wording.
  test.each(CODES)('%s names the licence as EUPL-1.2 and drops the retired BSL wording', (lang) => {
    expect(LANGS[lang]).toMatch(/EUPL-1\.2/);
    expect(LANGS[lang]).not.toMatch(/\bBU?SL\b|Business Source|MIT from 2030|MIT a partir/i);
  });

  // The privacy section says what the app counts by device, and says the two things
  // that make the count harmless: it is numbers only (the lead says so), and it holds
  // no one. Where it sits is the text's own business: a deployment replaces this file
  // with its own legal text, and may write it as a paragraph or as a point of its list
  // of what it processes, so a leading "- " is allowed and nothing is said about what
  // comes before it.
  const COUNTS = {
    en: { lead: '**What we count (numbers only):**', no: /not who/ },
    es: { lead: '**Lo que contamos (solo números):**', no: /ni quién/ },
    ca: { lead: '**El que comptem (només números):**', no: /ni qui,/ },
  };

  test.each(CODES)('%s says what is counted by device, and that it holds no one', (lang) => {
    const { lead, no } = COUNTS[lang];
    const found = sections(LANGS[lang])
      .flatMap((s) => s.body.split('\n'))
      .map((line) => line.trim().replace(/^- /, ''))
      .filter((line) => line.startsWith(lead));

    expect(found, `${lang} must name the per-device count once`).toHaveLength(1);
    expect(found[0]).toMatch(no);
  });
});

describe('the contact phone a group may ask for when booking', () => {
  // The request page promises the number is optional, seen only by whoever manages the
  // booking and deleted the day after; the privacy text has to say the same, in the
  // paragraph about who sees what inside a group, right after its first sentence.
  const SENTENCE = {
    es: 'Si el grupo lo pide al reservar, puedes dejar también un teléfono de contacto: es opcional, se guarda cifrado, solo lo ve quien gestiona esa reserva y se borra el día después de la reserva.',
    ca: "Si el grup ho demana en reservar, també pots deixar un telèfon de contacte: és opcional, es guarda xifrat, només el veu qui gestiona aquesta reserva i s'esborra l'endemà de la reserva.",
    en: 'If the group asks for it when you book, you can also leave a contact phone number: it is optional, it is stored encrypted, only those who manage that booking see it, and it is deleted the day after the booking.',
  };
  const FIRST_SENTENCE_END = {
    es: 'para que puedan responderte. ',
    ca: 'perquè et puguin respondre. ',
    en: 'so they can answer you. ',
  };

  test.each(CODES)('%s says it, once, right after the first sentence of the paragraph', (lang) => {
    const text = LANGS[lang];
    expect(text.split(SENTENCE[lang])).toHaveLength(2);
    expect(text).toContain(FIRST_SENTENCE_END[lang] + SENTENCE[lang]);
  });
});

describe('the note left with a reservation or an order', () => {
  // The request page offers a note with an order, like the one with a reservation: the
  // privacy text says who reads it and when it goes, and counts an order among the
  // requests that reach whoever runs a thing.
  const SENTENCE = {
    es: 'La nota que puedes dejar con una reserva o un encargo (para qué es, cómo lo quieres) la ves tú y quien gestiona esa cosa, que también la recibe en el correo de la solicitud y en el calendario que descarga. Se borra con la solicitud cuando borras tu cuenta; las copias que esa persona ya tenga en su correo o en su calendario quedan fuera de OIUEEI.',
    ca: "La nota que pots deixar amb una reserva o un encàrrec (per a què és, com el vols) la veus tu i qui gestiona aquesta cosa, que també la rep al correu de la sol·licitud i al calendari que descarrega. S'esborra amb la sol·licitud quan esborres el teu compte; les còpies que aquesta persona ja tingui al seu correu o al seu calendari queden fora d'OIUEEI.",
    en: 'The note you can leave with a reservation or an order (what it is for, how you want it) is seen by you and by whoever runs that thing, who also gets it in the request email and in the calendar they download. It is erased with the request when your account is deleted; the copies that person already has in their email or their calendar are outside OIUEEI.',
  };
  const REQUESTS = {
    es: 'una reserva o un encargo) le llega a quien gestiona esa cosa',
    ca: 'una reserva o un encàrrec) arriba a qui gestiona aquesta cosa',
    en: 'a reservation or an order) reaches whoever runs that thing',
  };

  test.each(CODES)(
    '%s says who reads it, that it travels in the email and the calendar, and what is erased',
    (lang) => {
      expect(LANGS[lang].split(SENTENCE[lang])).toHaveLength(2);
    }
  );

  test.each(CODES)('%s counts an order among the requests', (lang) => {
    expect(LANGS[lang]).toContain(REQUESTS[lang]);
  });
});

describe('what the members of a group that shares things see', () => {
  // The calendar of a shared thing names who holds each stretch, the figures say who
  // used it how much, and asking for a booking reaches its holder: the text says so.
  const SENTENCE = {
    es: 'En un grupo que comparte cosas (un coche, un dron), sus miembros ven el nombre de quien tiene cada reserva y su franja, y cuánto las ha usado cada persona cada mes; nunca su email ni su nota. Pedir a alguien que te ceda su reserva le hace llegar tu nombre, la franja y tu nota.',
    ca: 'En un grup que comparteix coses (un cotxe, un dron), els seus membres veuen el nom de qui té cada reserva i la seva franja, i quant les ha fet servir cada persona cada mes; mai el seu email ni la seva nota. Demanar a algú que et cedeixi la seva reserva li fa arribar el teu nom, la franja i la teva nota.',
    en: 'In a group that shares things (a car, a drone), its members see the name of whoever holds each booking of them and its stretch, and how much each person used them each month; never their email nor their note. Asking someone to give up their booking tells them your name, the stretch and your note.',
  };

  test.each(CODES)('%s says it, once', (lang) => {
    expect(LANGS[lang].split(SENTENCE[lang])).toHaveLength(2);
  });
});

describe('what a swap does', () => {
  // Accepting a swap changes who owns each thing, and the thing enters hidden: the
  // privacy text says so, and who sees a negotiation.
  const SENTENCE = {
    es: 'En un trueque, una negociación solo la ven sus dos partes, con sus nombres; aceptarla cambia para siempre de quién es cada cosa, cada una entra oculta para su nuevo dueño hasta que la vuelve a publicar, y el historial de cada cosa guarda el trueque.',
    ca: "En un bescanvi, una negociació només la veuen les seves dues parts, amb els seus noms; acceptar-la canvia per sempre de qui és cada cosa, cadascuna entra amagada per al seu nou propietari fins que la torna a publicar, i l'historial de cada cosa guarda el bescanvi.",
    en: 'In a swap, a negotiation is seen only by its two sides, with their names; accepting one changes who owns each thing for good, each enters hidden for its new owner until they put it back, and the history of each thing keeps the swap.',
  };

  test.each(CODES)('%s says it, once', (lang) => {
    expect(LANGS[lang].split(SENTENCE[lang])).toHaveLength(2);
  });
});

describe('the contact details a library may ask a borrower for', () => {
  // The request page promises they are seen only by those who run the loan and deleted
  // when it comes back; they are also kept encrypted, and the privacy text says so.
  const SENTENCE = {
    es: 'solo los ve quien gestiona ese préstamo, se guardan cifrados y se borran al devolverlo y, como mucho, 90 días después de la fecha de devolución.',
    ca: "només els veu qui gestiona aquest préstec, es guarden xifrats i s'esborren en tornar-la i, com a molt, 90 dies després de la data de devolució.",
    en: 'only those who manage that loan see them, they are stored encrypted, and they are deleted when it is returned and, at the latest, 90 days after the return date.',
  };

  test.each(CODES)('%s says they are stored encrypted, once', (lang) => {
    expect(LANGS[lang].split(SENTENCE[lang])).toHaveLength(2);
  });
});

describe('who answers for the contact details a library asks for', () => {
  // The library is the controller and the platform its processor: the privacy text says so
  // right after the contact-details sentence, and says whom to write to about them.
  const AFTER = {
    es: '90 días después de la fecha de devolución. ',
    ca: '90 dies després de la data de devolució. ',
    en: '90 days after the return date. ',
  };
  const SENTENCE = {
    es: 'De esos datos responde la biblioteca que te los pide, y la plataforma los guarda por su encargo: para ejercer tus derechos sobre ellos, escríbele a ella o al operador de esta instancia, que se lo hará llegar.',
    ca: "D'aquestes dades en respon la biblioteca que te les demana, i la plataforma les guarda per encàrrec seu: per exercir els teus drets sobre elles, escriu-li a ella o a l'operador d'aquesta instància, que li ho farà arribar.",
    en: "The library that asks you for these details answers for them, and the platform keeps them on its behalf: to exercise your rights over them, write to the library or to this instance's operator, who will pass it on.",
  };

  test.each(CODES)('%s says it, once, right after the contact details of a library', (lang) => {
    const text = LANGS[lang];
    expect(text.split(AFTER[lang] + SENTENCE[lang])).toHaveLength(2);
  });
});

describe('the terms a library may ask a borrower to accept', () => {
  // The request page can show a box to tick before borrowing; the privacy text says what
  // is kept of it, right after the sentence saying who answers for the contact details.
  const AFTER = {
    es: 'escríbele a ella o al operador de esta instancia, que se lo hará llegar. ',
    ca: "escriu-li a ella o a l'operador d'aquesta instància, que li ho farà arribar. ",
    en: "write to the library or to this instance's operator, who will pass it on. ",
  };
  const SENTENCE = {
    es: 'Si una biblioteca te pide que aceptes sus condiciones para prestarte algo, se guarda cuándo las aceptaste y cuáles eran.',
    ca: 'Si una biblioteca et demana que acceptis les seves condicions per deixar-te alguna cosa, es guarda quan les vas acceptar i quines eren.',
    en: 'If a library asks you to accept its terms in order to lend you something, it keeps when you accepted them and which they were.',
  };

  test.each(CODES)('%s says it, once, right after the contact details of a library', (lang) => {
    const text = LANGS[lang];
    expect(text.split(SENTENCE[lang])).toHaveLength(2);
    expect(text).toContain(AFTER[lang] + SENTENCE[lang]);
  });
});

describe('what is seen of a profile, of a team page and of an invitation', () => {
  // Three things the paragraph about who sees what inside a group has to say: a profile
  // is seen by people who share a group (`can_view_user`, `UserPublicSerializer`), a
  // curator's page travels with the group (`NetworkPointSerializer`), and an emailed
  // invitation leaves a year-long fingerprint of the address (`InvitationRecord`), and a
  // member's suggestion to invite somebody expires (`InvitationProposal`).
  const SENTENCES = {
    es: [
      'Tu perfil (nombre público, presentación, «acerca de ti» y foto) lo ve quien comparte algún grupo contigo, nunca tu email, tu idioma ni tus datos demográficos.',
      'Quien dinamiza un grupo puede tener en él una página con el nombre de su entidad, un logo, una presentación y un contacto (y, en una red, la dirección y el horario de su punto de recogida): se ve junto con el grupo, también sin cuenta si el grupo es público.',
      'Si alguien te invita por email, el grupo guarda durante un año una huella de tu dirección (no la dirección) para no volver a invitarte; se borra pasado ese año.',
      'Si un miembro propone invitarte, quienes dinamizan el grupo ven tu dirección y su nota; la propuesta se borra a los 60 días si nadie la responde y al año de responderse.',
    ],
    ca: [
      'El teu perfil (nom públic, presentació, «sobre tu» i foto) el veu qui comparteix algun grup amb tu, mai el teu email, el teu idioma ni les teves dades demogràfiques.',
      "Qui dinamitza un grup hi pot tenir una pàgina amb el nom de la seva entitat, un logo, una presentació i un contacte (i, en una xarxa, l'adreça i l'horari del seu punt de recollida): es veu juntament amb el grup, també sense compte si el grup és públic.",
      "Si algú et convida per email, el grup guarda durant un any una empremta de la teva adreça (no l'adreça) per no tornar a convidar-te; s'esborra passat aquest any.",
      "Si un membre proposa convidar-te, qui dinamitza el grup veu la teva adreça i la seva nota; la proposta s'esborra als 60 dies si ningú la respon i a l'any de respondre-la.",
    ],
    en: [
      'Your profile (public name, bio, about and photo) is seen by the people who share a group with you, never your email, your language or your demographic details.',
      'Whoever runs a group can have a page in it with the name of their organisation, a logo, an introduction and a contact (and, in a network, the address and hours of their pickup point): it is seen together with the group, also without an account if the group is public.',
      'If someone invites you by email, the group keeps for a year a fingerprint of your address (not the address) so as not to invite you again; it is deleted after that year.',
      'If a member proposes inviting you, the people who run the group see your address and their note; the proposal is deleted after 60 days if nobody answers it and a year after it is answered.',
    ],
  };
  const PARAGRAPH_LEAD = {
    es: '**Quién ve qué dentro de un grupo:**',
    ca: "**Qui veu què dins d'un grup:**",
    en: '**Who sees what inside a group:**',
  };

  test.each(CODES.flatMap((lang) => [0, 1, 2, 3].map((i) => [lang, i])))(
    '%s says sentence %i once, inside that paragraph',
    (lang, i) => {
      const text = LANGS[lang];
      const sentence = SENTENCES[lang][i];
      expect(text.split(sentence)).toHaveLength(2);
      const paragraph = text.split('\n').find((line) => line.startsWith(PARAGRAPH_LEAD[lang]));
      expect(paragraph).toContain(sentence);
    }
  );
});
