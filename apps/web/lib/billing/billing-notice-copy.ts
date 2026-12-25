/**
 * Billing notices (OI-190) — the COPY, in every active locale (lt en ru nl de
 * pl sv da). PURE: no IO, no env, no clock. The same pattern as the company
 * registration e-mails (#3320): one module, one record per locale, polite form.
 *
 * WHAT THE TEXT MAY SAY: a fact about the organization's subscription and where
 * to act. No price, no amount, no date the platform did not receive: the money
 * is shown ONLY on Stripe's own hosted invoice page, which the e-mail links.
 * No personal data: the text never names a person or an address.
 *
 * Placeholders: `{invoice}` = Stripe's hosted invoice page (a line holding it is
 * dropped when the event carried none), `{account}` = the account billing page.
 */

export const BILLING_NOTICE_LOCALES = ["lt", "en", "ru", "nl", "de", "pl", "sv", "da"] as const;
export type BillingNoticeLocale = (typeof BILLING_NOTICE_LOCALES)[number];

export type BillingNoticeKind =
  | "payment_succeeded"
  | "payment_failed"
  | "renewal_upcoming"
  | "dispute_opened"
  | "dispute_won"
  | "dispute_lost"
  /** customer.subscription.updated: cancel_at_period_end turned on (terms v4 M3). */
  | "cancellation_scheduled"
  /** customer.subscription.deleted: the subscription ended (terms v4 M3). */
  | "subscription_ended";

export type BillingHoldKind = "open" | "lost_unpaid";

type EmailCopy = { readonly subject: string; readonly lines: readonly string[] };

type LocaleCopy = {
  readonly email: Record<BillingNoticeKind, EmailCopy>;
  /** In-app sentence on the account billing section while a hold applies. */
  readonly hold: Record<BillingHoldKind, string>;
  /** Subject prefix for a Stripe TEST-mode event (no real money moved). */
  readonly testPrefix: string;
  /** First paid invoice only: the Paid Services Terms version + hash accepted
   *  with the order (terms v4 M13). `{version}`, `{sha256}`. */
  readonly termsLine: string;
  readonly signOff: string;
};

const SUPPORT = "info@labourmarket.ai";

const COPY: Record<BillingNoticeLocale, LocaleCopy> = {
  en: {
    termsLine: "Paid Services Terms accepted with this order: version {version}, SHA-256 {sha256}.",
    testPrefix: "[TEST]",
    signOff: `Kind regards,\nThe LabourMarket.ai team\n${SUPPORT}`,
    email: {
      payment_succeeded: {
        subject: "Payment received – LabourMarket.ai",
        lines: [
          "Hello,",
          "Thank you. The payment for your organisation's LabourMarket.ai subscription has been received.",
          "Invoice and receipt: {invoice}",
          "Billing settings: {account}",
        ],
      },
      payment_failed: {
        subject: "Payment failed – LabourMarket.ai",
        lines: [
          "Hello,",
          "We could not collect the payment for your organisation's LabourMarket.ai subscription.",
          "Please update the payment method so that the paid plan continues: {account}",
          "Invoice: {invoice}",
        ],
      },
      renewal_upcoming: {
        subject: "Your subscription renews soon – LabourMarket.ai",
        lines: [
          "Hello,",
          "Your organisation's LabourMarket.ai subscription renews soon. The invoice will be sent once it is issued.",
          "You can review the plan and the payment method here: {account}",
        ],
      },
      dispute_opened: {
        subject: "Paid features suspended: payment dispute – LabourMarket.ai",
        lines: [
          "Hello,",
          "A dispute (chargeback) was opened on a payment for your organisation's LabourMarket.ai subscription.",
          "While the dispute is open, the paid features are suspended and the organisation uses the free plan. Nothing has been deleted: only new additions above the free plan's limits are refused.",
          "The paid features return automatically if the dispute is closed in your favour. If the dispute was not intended, please contact your bank or write to us.",
          "Billing settings: {account}",
        ],
      },
      dispute_won: {
        subject: "Paid features restored – LabourMarket.ai",
        lines: [
          "Hello,",
          "The payment dispute was closed in your favour. Your organisation's paid features are active again.",
          "Billing settings: {account}",
        ],
      },
      cancellation_scheduled: {
        subject: "Subscription cancelled – LabourMarket.ai",
        lines: [
          "Hello,",
          "The cancellation of your organisation's LabourMarket.ai subscription has been received. The paid features stay active until the end of the paid period, and nothing more is charged after it.",
          "Nothing is deleted: the organisation's data, projects and records stay. The end date is shown in the billing settings: {account}",
        ],
      },
      subscription_ended: {
        subject: "Subscription ended – LabourMarket.ai",
        lines: [
          "Hello,",
          "Your organisation's LabourMarket.ai subscription has ended. The organisation now uses the free plan, and nothing more is charged.",
          "Nothing has been deleted: only new additions above the free plan's limits are refused. You can subscribe again at any time: {account}",
        ],
      },
      dispute_lost: {
        subject: "Payment dispute closed: paid features stay suspended – LabourMarket.ai",
        lines: [
          "Hello,",
          "The payment dispute was closed against the payment. The paid features stay suspended until a new subscription payment is made. Nothing has been deleted.",
          "Billing settings and payment method: {account}",
        ],
      },
    },
    hold: {
      open: "A payment dispute (chargeback) is open on this organisation's subscription. The paid features are suspended until the dispute is closed in your favour. Nothing has been deleted; only new additions above the free plan's limits are refused.",
      lost_unpaid: "A payment dispute was closed against the payment. The paid features stay suspended until a new subscription payment is made. Nothing has been deleted.",
    },
  },
  lt: {
    termsLine: "Su šiuo užsakymu priimtos Mokamų paslaugų sąlygos: versija {version}, SHA-256 {sha256}.",
    testPrefix: "[TESTAS]",
    signOff: `Pagarbiai,\nLabourMarket.ai komanda\n${SUPPORT}`,
    email: {
      payment_succeeded: {
        subject: "Mokėjimas gautas – LabourMarket.ai",
        lines: [
          "Sveiki,",
          "Dėkojame. Jūsų organizacijos LabourMarket.ai prenumeratos mokėjimas gautas.",
          "Sąskaita ir kvitas: {invoice}",
          "Atsiskaitymo nustatymai: {account}",
        ],
      },
      payment_failed: {
        subject: "Mokėjimas nepavyko – LabourMarket.ai",
        lines: [
          "Sveiki,",
          "Nepavyko nuskaičiuoti Jūsų organizacijos LabourMarket.ai prenumeratos mokėjimo.",
          "Prašome atnaujinti mokėjimo būdą, kad mokamas planas tęstųsi: {account}",
          "Sąskaita: {invoice}",
        ],
      },
      renewal_upcoming: {
        subject: "Jūsų prenumerata netrukus atsinaujins – LabourMarket.ai",
        lines: [
          "Sveiki,",
          "Jūsų organizacijos LabourMarket.ai prenumerata netrukus atsinaujins. Sąskaitą atsiųsime, kai ji bus išrašyta.",
          "Planą ir mokėjimo būdą galite peržiūrėti čia: {account}",
        ],
      },
      dispute_opened: {
        subject: "Mokamos funkcijos sustabdytos: mokėjimo ginčas – LabourMarket.ai",
        lines: [
          "Sveiki,",
          "Dėl Jūsų organizacijos LabourMarket.ai prenumeratos mokėjimo pradėtas ginčas (mokėjimo užginčijimas).",
          "Kol ginčas vyksta, mokamos funkcijos sustabdytos ir organizacija naudoja nemokamą planą. Niekas neištrinta: atsisakoma tik naujų įrašų, viršijančių nemokamo plano ribas.",
          "Mokamos funkcijos automatiškai grįš, jei ginčas bus išspręstas Jūsų naudai. Jei ginčo nesiekėte, susisiekite su savo banku arba parašykite mums.",
          "Atsiskaitymo nustatymai: {account}",
        ],
      },
      dispute_won: {
        subject: "Mokamos funkcijos atkurtos – LabourMarket.ai",
        lines: [
          "Sveiki,",
          "Mokėjimo ginčas išspręstas Jūsų naudai. Jūsų organizacijos mokamos funkcijos vėl veikia.",
          "Atsiskaitymo nustatymai: {account}",
        ],
      },
      cancellation_scheduled: {
        subject: "Prenumerata atšaukta – LabourMarket.ai",
        lines: [
          "Sveiki,",
          "Gavome jūsų organizacijos LabourMarket.ai prenumeratos atšaukimą. Mokamos funkcijos veikia iki apmokėto laikotarpio pabaigos, o po jo daugiau niekas neapmokestinama.",
          "Niekas neištrinama: organizacijos duomenys, projektai ir įrašai lieka. Pabaigos data rodoma atsiskaitymo nustatymuose: {account}",
        ],
      },
      subscription_ended: {
        subject: "Prenumerata baigėsi – LabourMarket.ai",
        lines: [
          "Sveiki,",
          "Jūsų organizacijos LabourMarket.ai prenumerata baigėsi. Organizacija dabar naudoja nemokamą planą, ir daugiau niekas neapmokestinama.",
          "Niekas neištrinta: atsisakoma tik naujų papildymų, viršijančių nemokamo plano ribas. Bet kada galite vėl užsisakyti: {account}",
        ],
      },
      dispute_lost: {
        subject: "Mokėjimo ginčas baigtas: mokamos funkcijos lieka sustabdytos – LabourMarket.ai",
        lines: [
          "Sveiki,",
          "Mokėjimo ginčas baigtas ne mokėjimo naudai. Mokamos funkcijos lieka sustabdytos, kol bus atliktas naujas prenumeratos mokėjimas. Niekas neištrinta.",
          "Atsiskaitymo nustatymai ir mokėjimo būdas: {account}",
        ],
      },
    },
    hold: {
      open: "Dėl šios organizacijos prenumeratos mokėjimo vyksta ginčas (mokėjimo užginčijimas). Mokamos funkcijos sustabdytos, kol ginčas bus išspręstas Jūsų naudai. Niekas neištrinta; atsisakoma tik naujų įrašų, viršijančių nemokamo plano ribas.",
      lost_unpaid: "Mokėjimo ginčas baigtas ne mokėjimo naudai. Mokamos funkcijos lieka sustabdytos, kol bus atliktas naujas prenumeratos mokėjimas. Niekas neištrinta.",
    },
  },
  ru: {
    termsLine: "С этим заказом приняты Условия платных услуг: версия {version}, SHA-256 {sha256}.",
    testPrefix: "[ТЕСТ]",
    signOff: `С уважением,\nКоманда LabourMarket.ai\n${SUPPORT}`,
    email: {
      payment_succeeded: {
        subject: "Платёж получен – LabourMarket.ai",
        lines: [
          "Здравствуйте,",
          "Благодарим Вас. Платёж за подписку LabourMarket.ai Вашей организации получен.",
          "Счёт и квитанция: {invoice}",
          "Настройки оплаты: {account}",
        ],
      },
      payment_failed: {
        subject: "Платёж не прошёл – LabourMarket.ai",
        lines: [
          "Здравствуйте,",
          "Нам не удалось списать платёж за подписку LabourMarket.ai Вашей организации.",
          "Пожалуйста, обновите способ оплаты, чтобы платный тариф продолжал действовать: {account}",
          "Счёт: {invoice}",
        ],
      },
      renewal_upcoming: {
        subject: "Ваша подписка скоро продлится – LabourMarket.ai",
        lines: [
          "Здравствуйте,",
          "Подписка LabourMarket.ai Вашей организации скоро продлится. Счёт будет отправлен после его выставления.",
          "Тариф и способ оплаты можно проверить здесь: {account}",
        ],
      },
      dispute_opened: {
        subject: "Платные функции приостановлены: спор по платежу – LabourMarket.ai",
        lines: [
          "Здравствуйте,",
          "По платежу за подписку LabourMarket.ai Вашей организации открыт спор (чарджбэк).",
          "Пока спор открыт, платные функции приостановлены и организация пользуется бесплатным тарифом. Ничего не удалено: отклоняются только новые добавления сверх лимитов бесплатного тарифа.",
          "Платные функции вернутся автоматически, если спор будет закрыт в Вашу пользу. Если Вы не собирались оспаривать платёж, обратитесь в свой банк или напишите нам.",
          "Настройки оплаты: {account}",
        ],
      },
      dispute_won: {
        subject: "Платные функции восстановлены – LabourMarket.ai",
        lines: [
          "Здравствуйте,",
          "Спор по платежу закрыт в Вашу пользу. Платные функции Вашей организации снова действуют.",
          "Настройки оплаты: {account}",
        ],
      },
      cancellation_scheduled: {
        subject: "Подписка отменена – LabourMarket.ai",
        lines: [
          "Здравствуйте,",
          "Мы получили отмену подписки LabourMarket.ai вашей организации. Платные функции действуют до конца оплаченного периода, после него ничего больше не списывается.",
          "Ничего не удаляется: данные, проекты и записи организации сохраняются. Дата окончания указана в настройках оплаты: {account}",
        ],
      },
      subscription_ended: {
        subject: "Подписка закончилась – LabourMarket.ai",
        lines: [
          "Здравствуйте,",
          "Подписка LabourMarket.ai вашей организации закончилась. Организация теперь пользуется бесплатным планом, и ничего больше не списывается.",
          "Ничего не удалено: отклоняются только новые добавления сверх лимитов бесплатного плана. Подписаться снова можно в любое время: {account}",
        ],
      },
      dispute_lost: {
        subject: "Спор по платежу закрыт: платные функции остаются приостановленными – LabourMarket.ai",
        lines: [
          "Здравствуйте,",
          "Спор по платежу закрыт не в пользу платежа. Платные функции остаются приостановленными до нового платежа за подписку. Ничего не удалено.",
          "Настройки оплаты и способ оплаты: {account}",
        ],
      },
    },
    hold: {
      open: "По подписке этой организации открыт спор по платежу (чарджбэк). Платные функции приостановлены, пока спор не будет закрыт в Вашу пользу. Ничего не удалено; отклоняются только новые добавления сверх лимитов бесплатного тарифа.",
      lost_unpaid: "Спор по платежу закрыт не в пользу платежа. Платные функции остаются приостановленными до нового платежа за подписку. Ничего не удалено.",
    },
  },
  nl: {
    termsLine: "Met deze bestelling geaccepteerde Voorwaarden voor betaalde diensten: versie {version}, SHA-256 {sha256}.",
    testPrefix: "[TEST]",
    signOff: `Met vriendelijke groet,\nHet team van LabourMarket.ai\n${SUPPORT}`,
    email: {
      payment_succeeded: {
        subject: "Betaling ontvangen – LabourMarket.ai",
        lines: [
          "Goedendag,",
          "Hartelijk dank. De betaling voor het LabourMarket.ai-abonnement van uw organisatie is ontvangen.",
          "Factuur en betaalbewijs: {invoice}",
          "Factuurinstellingen: {account}",
        ],
      },
      payment_failed: {
        subject: "Betaling mislukt – LabourMarket.ai",
        lines: [
          "Goedendag,",
          "Wij konden de betaling voor het LabourMarket.ai-abonnement van uw organisatie niet innen.",
          "Werk de betaalmethode bij zodat het betaalde abonnement doorloopt: {account}",
          "Factuur: {invoice}",
        ],
      },
      renewal_upcoming: {
        subject: "Uw abonnement wordt binnenkort verlengd – LabourMarket.ai",
        lines: [
          "Goedendag,",
          "Het LabourMarket.ai-abonnement van uw organisatie wordt binnenkort verlengd. De factuur wordt verstuurd zodra deze is opgemaakt.",
          "U kunt het abonnement en de betaalmethode hier bekijken: {account}",
        ],
      },
      dispute_opened: {
        subject: "Betaalde functies opgeschort: betalingsgeschil – LabourMarket.ai",
        lines: [
          "Goedendag,",
          "Er is een geschil (chargeback) geopend over een betaling voor het LabourMarket.ai-abonnement van uw organisatie.",
          "Zolang het geschil loopt, zijn de betaalde functies opgeschort en gebruikt de organisatie het gratis abonnement. Er is niets verwijderd: alleen nieuwe toevoegingen boven de limieten van het gratis abonnement worden geweigerd.",
          "De betaalde functies komen automatisch terug als het geschil in uw voordeel wordt gesloten. Was het geschil niet de bedoeling, neem dan contact op met uw bank of schrijf ons.",
          "Factuurinstellingen: {account}",
        ],
      },
      dispute_won: {
        subject: "Betaalde functies hersteld – LabourMarket.ai",
        lines: [
          "Goedendag,",
          "Het betalingsgeschil is in uw voordeel gesloten. De betaalde functies van uw organisatie zijn weer actief.",
          "Factuurinstellingen: {account}",
        ],
      },
      cancellation_scheduled: {
        subject: "Abonnement opgezegd – LabourMarket.ai",
        lines: [
          "Hallo,",
          "We hebben de opzegging van het LabourMarket.ai-abonnement van uw organisatie ontvangen. De betaalde functies blijven actief tot het einde van de betaalde periode; daarna wordt niets meer in rekening gebracht.",
          "Er wordt niets verwijderd: de gegevens, projecten en registraties van de organisatie blijven bestaan. De einddatum staat in de factuurinstellingen: {account}",
        ],
      },
      subscription_ended: {
        subject: "Abonnement beëindigd – LabourMarket.ai",
        lines: [
          "Hallo,",
          "Het LabourMarket.ai-abonnement van uw organisatie is beëindigd. De organisatie gebruikt nu het gratis abonnement en er wordt niets meer in rekening gebracht.",
          "Er is niets verwijderd: alleen nieuwe toevoegingen boven de limieten van het gratis abonnement worden geweigerd. U kunt op elk moment opnieuw een abonnement nemen: {account}",
        ],
      },
      dispute_lost: {
        subject: "Betalingsgeschil gesloten: betaalde functies blijven opgeschort – LabourMarket.ai",
        lines: [
          "Goedendag,",
          "Het betalingsgeschil is gesloten ten nadele van de betaling. De betaalde functies blijven opgeschort tot er een nieuwe abonnementsbetaling is gedaan. Er is niets verwijderd.",
          "Factuurinstellingen en betaalmethode: {account}",
        ],
      },
    },
    hold: {
      open: "Er loopt een betalingsgeschil (chargeback) over het abonnement van deze organisatie. De betaalde functies zijn opgeschort tot het geschil in uw voordeel wordt gesloten. Er is niets verwijderd; alleen nieuwe toevoegingen boven de limieten van het gratis abonnement worden geweigerd.",
      lost_unpaid: "Het betalingsgeschil is gesloten ten nadele van de betaling. De betaalde functies blijven opgeschort tot er een nieuwe abonnementsbetaling is gedaan. Er is niets verwijderd.",
    },
  },
  de: {
    termsLine: "Mit dieser Bestellung akzeptierte Bedingungen für kostenpflichtige Leistungen: Version {version}, SHA-256 {sha256}.",
    testPrefix: "[TEST]",
    signOff: `Mit freundlichen Grüßen\nIhr LabourMarket.ai-Team\n${SUPPORT}`,
    email: {
      payment_succeeded: {
        subject: "Zahlung erhalten – LabourMarket.ai",
        lines: [
          "Guten Tag,",
          "vielen Dank. Die Zahlung für das LabourMarket.ai-Abonnement Ihrer Organisation ist eingegangen.",
          "Rechnung und Beleg: {invoice}",
          "Abrechnungseinstellungen: {account}",
        ],
      },
      payment_failed: {
        subject: "Zahlung fehlgeschlagen – LabourMarket.ai",
        lines: [
          "Guten Tag,",
          "die Zahlung für das LabourMarket.ai-Abonnement Ihrer Organisation konnte nicht eingezogen werden.",
          "Bitte aktualisieren Sie die Zahlungsmethode, damit der kostenpflichtige Tarif weiterläuft: {account}",
          "Rechnung: {invoice}",
        ],
      },
      renewal_upcoming: {
        subject: "Ihr Abonnement verlängert sich bald – LabourMarket.ai",
        lines: [
          "Guten Tag,",
          "das LabourMarket.ai-Abonnement Ihrer Organisation verlängert sich bald. Die Rechnung wird versandt, sobald sie ausgestellt ist.",
          "Tarif und Zahlungsmethode können Sie hier prüfen: {account}",
        ],
      },
      dispute_opened: {
        subject: "Kostenpflichtige Funktionen ausgesetzt: Zahlungsstreit – LabourMarket.ai",
        lines: [
          "Guten Tag,",
          "zu einer Zahlung für das LabourMarket.ai-Abonnement Ihrer Organisation wurde ein Streitfall (Rückbuchung) eröffnet.",
          "Solange der Streitfall offen ist, sind die kostenpflichtigen Funktionen ausgesetzt und die Organisation nutzt den kostenlosen Tarif. Es wurde nichts gelöscht: Abgelehnt werden nur neue Einträge über den Grenzen des kostenlosen Tarifs.",
          "Die kostenpflichtigen Funktionen kehren automatisch zurück, wenn der Streitfall zu Ihren Gunsten geschlossen wird. War der Streitfall nicht beabsichtigt, wenden Sie sich bitte an Ihre Bank oder schreiben Sie uns.",
          "Abrechnungseinstellungen: {account}",
        ],
      },
      dispute_won: {
        subject: "Kostenpflichtige Funktionen wiederhergestellt – LabourMarket.ai",
        lines: [
          "Guten Tag,",
          "der Zahlungsstreit wurde zu Ihren Gunsten geschlossen. Die kostenpflichtigen Funktionen Ihrer Organisation sind wieder aktiv.",
          "Abrechnungseinstellungen: {account}",
        ],
      },
      cancellation_scheduled: {
        subject: "Abonnement gekündigt – LabourMarket.ai",
        lines: [
          "Hallo,",
          "Die Kündigung des LabourMarket.ai-Abonnements Ihrer Organisation ist eingegangen. Die bezahlten Funktionen bleiben bis zum Ende der bezahlten Periode aktiv; danach wird nichts mehr berechnet.",
          "Es wird nichts gelöscht: Daten, Projekte und Aufzeichnungen der Organisation bleiben erhalten. Das Enddatum steht in den Abrechnungseinstellungen: {account}",
        ],
      },
      subscription_ended: {
        subject: "Abonnement beendet – LabourMarket.ai",
        lines: [
          "Hallo,",
          "Das LabourMarket.ai-Abonnement Ihrer Organisation ist beendet. Die Organisation nutzt jetzt den kostenlosen Tarif, und es wird nichts mehr berechnet.",
          "Es wurde nichts gelöscht: Nur neue Ergänzungen über die Grenzen des kostenlosen Tarifs hinaus werden abgelehnt. Sie können jederzeit wieder abonnieren: {account}",
        ],
      },
      dispute_lost: {
        subject: "Zahlungsstreit geschlossen: kostenpflichtige Funktionen bleiben ausgesetzt – LabourMarket.ai",
        lines: [
          "Guten Tag,",
          "der Zahlungsstreit wurde zulasten der Zahlung geschlossen. Die kostenpflichtigen Funktionen bleiben ausgesetzt, bis eine neue Abonnementzahlung erfolgt. Es wurde nichts gelöscht.",
          "Abrechnungseinstellungen und Zahlungsmethode: {account}",
        ],
      },
    },
    hold: {
      open: "Zum Abonnement dieser Organisation ist ein Zahlungsstreit (Rückbuchung) offen. Die kostenpflichtigen Funktionen sind ausgesetzt, bis der Streitfall zu Ihren Gunsten geschlossen wird. Es wurde nichts gelöscht; abgelehnt werden nur neue Einträge über den Grenzen des kostenlosen Tarifs.",
      lost_unpaid: "Der Zahlungsstreit wurde zulasten der Zahlung geschlossen. Die kostenpflichtigen Funktionen bleiben ausgesetzt, bis eine neue Abonnementzahlung erfolgt. Es wurde nichts gelöscht.",
    },
  },
  pl: {
    termsLine: "Warunki usług płatnych zaakceptowane przy tym zamówieniu: wersja {version}, SHA-256 {sha256}.",
    testPrefix: "[TEST]",
    signOff: `Z poważaniem\nZespół LabourMarket.ai\n${SUPPORT}`,
    email: {
      payment_succeeded: {
        subject: "Płatność otrzymana – LabourMarket.ai",
        lines: [
          "Dzień dobry,",
          "Dziękujemy. Płatność za subskrypcję LabourMarket.ai Państwa organizacji została otrzymana.",
          "Faktura i potwierdzenie: {invoice}",
          "Ustawienia rozliczeń: {account}",
        ],
      },
      payment_failed: {
        subject: "Płatność nie powiodła się – LabourMarket.ai",
        lines: [
          "Dzień dobry,",
          "Nie udało się pobrać płatności za subskrypcję LabourMarket.ai Państwa organizacji.",
          "Prosimy zaktualizować metodę płatności, aby płatny plan był kontynuowany: {account}",
          "Faktura: {invoice}",
        ],
      },
      renewal_upcoming: {
        subject: "Subskrypcja wkrótce się odnowi – LabourMarket.ai",
        lines: [
          "Dzień dobry,",
          "Subskrypcja LabourMarket.ai Państwa organizacji wkrótce się odnowi. Faktura zostanie wysłana po jej wystawieniu.",
          "Plan i metodę płatności można sprawdzić tutaj: {account}",
        ],
      },
      dispute_opened: {
        subject: "Płatne funkcje zawieszone: spór dotyczący płatności – LabourMarket.ai",
        lines: [
          "Dzień dobry,",
          "W sprawie płatności za subskrypcję LabourMarket.ai Państwa organizacji otwarto spór (obciążenie zwrotne).",
          "Dopóki spór trwa, płatne funkcje są zawieszone, a organizacja korzysta z bezpłatnego planu. Nic nie zostało usunięte: odrzucane są tylko nowe pozycje ponad limity bezpłatnego planu.",
          "Płatne funkcje wrócą automatycznie, jeśli spór zostanie rozstrzygnięty na Państwa korzyść. Jeśli spór nie był zamierzony, prosimy o kontakt z bankiem lub z nami.",
          "Ustawienia rozliczeń: {account}",
        ],
      },
      dispute_won: {
        subject: "Płatne funkcje przywrócone – LabourMarket.ai",
        lines: [
          "Dzień dobry,",
          "Spór dotyczący płatności został rozstrzygnięty na Państwa korzyść. Płatne funkcje Państwa organizacji znów działają.",
          "Ustawienia rozliczeń: {account}",
        ],
      },
      cancellation_scheduled: {
        subject: "Subskrypcja anulowana – LabourMarket.ai",
        lines: [
          "Dzień dobry,",
          "Otrzymaliśmy anulowanie subskrypcji LabourMarket.ai Państwa organizacji. Płatne funkcje działają do końca opłaconego okresu, a po nim nic więcej nie jest pobierane.",
          "Nic nie jest usuwane: dane, projekty i zapisy organizacji pozostają. Data zakończenia jest widoczna w ustawieniach rozliczeń: {account}",
        ],
      },
      subscription_ended: {
        subject: "Subskrypcja zakończona – LabourMarket.ai",
        lines: [
          "Dzień dobry,",
          "Subskrypcja LabourMarket.ai Państwa organizacji zakończyła się. Organizacja korzysta teraz z planu bezpłatnego i nic więcej nie jest pobierane.",
          "Nic nie zostało usunięte: odrzucane są tylko nowe dodania ponad limity planu bezpłatnego. W każdej chwili można ponownie wykupić subskrypcję: {account}",
        ],
      },
      dispute_lost: {
        subject: "Spór dotyczący płatności zamknięty: płatne funkcje pozostają zawieszone – LabourMarket.ai",
        lines: [
          "Dzień dobry,",
          "Spór dotyczący płatności został zamknięty na niekorzyść płatności. Płatne funkcje pozostają zawieszone do czasu nowej płatności za subskrypcję. Nic nie zostało usunięte.",
          "Ustawienia rozliczeń i metoda płatności: {account}",
        ],
      },
    },
    hold: {
      open: "W sprawie subskrypcji tej organizacji trwa spór dotyczący płatności (obciążenie zwrotne). Płatne funkcje są zawieszone do czasu rozstrzygnięcia sporu na Państwa korzyść. Nic nie zostało usunięte; odrzucane są tylko nowe pozycje ponad limity bezpłatnego planu.",
      lost_unpaid: "Spór dotyczący płatności został zamknięty na niekorzyść płatności. Płatne funkcje pozostają zawieszone do czasu nowej płatności za subskrypcję. Nic nie zostało usunięte.",
    },
  },
  sv: {
    termsLine: "Villkoren för betaltjänster som godkändes med denna beställning: version {version}, SHA-256 {sha256}.",
    testPrefix: "[TEST]",
    signOff: `Med vänliga hälsningar\nLabourMarket.ai-teamet\n${SUPPORT}`,
    email: {
      payment_succeeded: {
        subject: "Betalning mottagen – LabourMarket.ai",
        lines: [
          "Hej,",
          "Tack. Betalningen för din organisations LabourMarket.ai-abonnemang har tagits emot.",
          "Faktura och kvitto: {invoice}",
          "Faktureringsinställningar: {account}",
        ],
      },
      payment_failed: {
        subject: "Betalningen misslyckades – LabourMarket.ai",
        lines: [
          "Hej,",
          "Vi kunde inte dra betalningen för din organisations LabourMarket.ai-abonnemang.",
          "Uppdatera betalningsmetoden så att den betalda planen fortsätter: {account}",
          "Faktura: {invoice}",
        ],
      },
      renewal_upcoming: {
        subject: "Ditt abonnemang förnyas snart – LabourMarket.ai",
        lines: [
          "Hej,",
          "Din organisations LabourMarket.ai-abonnemang förnyas snart. Fakturan skickas när den har utfärdats.",
          "Du kan se planen och betalningsmetoden här: {account}",
        ],
      },
      dispute_opened: {
        subject: "Betalda funktioner pausade: betalningstvist – LabourMarket.ai",
        lines: [
          "Hej,",
          "En tvist (återdebitering) har öppnats för en betalning för din organisations LabourMarket.ai-abonnemang.",
          "Medan tvisten pågår är de betalda funktionerna pausade och organisationen använder den kostnadsfria planen. Inget har raderats: endast nya tillägg över den kostnadsfria planens gränser nekas.",
          "De betalda funktionerna kommer tillbaka automatiskt om tvisten avgörs till din fördel. Om tvisten inte var avsedd, kontakta din bank eller skriv till oss.",
          "Faktureringsinställningar: {account}",
        ],
      },
      dispute_won: {
        subject: "Betalda funktioner återställda – LabourMarket.ai",
        lines: [
          "Hej,",
          "Betalningstvisten har avgjorts till din fördel. Din organisations betalda funktioner är aktiva igen.",
          "Faktureringsinställningar: {account}",
        ],
      },
      cancellation_scheduled: {
        subject: "Abonnemanget är uppsagt – LabourMarket.ai",
        lines: [
          "Hej,",
          "Vi har tagit emot uppsägningen av din organisations LabourMarket.ai-abonnemang. De betalda funktionerna är aktiva till slutet av den betalda perioden, och därefter debiteras inget mer.",
          "Inget raderas: organisationens data, projekt och registreringar finns kvar. Slutdatumet visas i faktureringsinställningarna: {account}",
        ],
      },
      subscription_ended: {
        subject: "Abonnemanget har upphört – LabourMarket.ai",
        lines: [
          "Hej,",
          "Din organisations LabourMarket.ai-abonnemang har upphört. Organisationen använder nu den kostnadsfria planen, och inget mer debiteras.",
          "Inget har raderats: endast nya tillägg över den kostnadsfria planens gränser nekas. Du kan teckna ett nytt abonnemang när som helst: {account}",
        ],
      },
      dispute_lost: {
        subject: "Betalningstvist avslutad: betalda funktioner förblir pausade – LabourMarket.ai",
        lines: [
          "Hej,",
          "Betalningstvisten avslutades till betalningens nackdel. De betalda funktionerna förblir pausade tills en ny abonnemangsbetalning har gjorts. Inget har raderats.",
          "Faktureringsinställningar och betalningsmetod: {account}",
        ],
      },
    },
    hold: {
      open: "En betalningstvist (återdebitering) pågår för den här organisationens abonnemang. De betalda funktionerna är pausade tills tvisten avgörs till din fördel. Inget har raderats; endast nya tillägg över den kostnadsfria planens gränser nekas.",
      lost_unpaid: "Betalningstvisten avslutades till betalningens nackdel. De betalda funktionerna förblir pausade tills en ny abonnemangsbetalning har gjorts. Inget har raderats.",
    },
  },
  da: {
    termsLine: "Vilkårene for betalte tjenester, som blev accepteret med denne bestilling: version {version}, SHA-256 {sha256}.",
    testPrefix: "[TEST]",
    signOff: `Med venlig hilsen\nLabourMarket.ai-teamet\n${SUPPORT}`,
    email: {
      payment_succeeded: {
        subject: "Betaling modtaget – LabourMarket.ai",
        lines: [
          "Hej",
          "Tak. Vi har modtaget betalingen for din organisations LabourMarket.ai-abonnement.",
          "Faktura og kvittering: {invoice}",
          "Faktureringsindstillinger: {account}",
        ],
      },
      payment_failed: {
        subject: "Betalingen mislykkedes – LabourMarket.ai",
        lines: [
          "Hej",
          "Vi kunne ikke trække betalingen for din organisations LabourMarket.ai-abonnement.",
          "Opdatér betalingsmetoden, så den betalte plan fortsætter: {account}",
          "Faktura: {invoice}",
        ],
      },
      renewal_upcoming: {
        subject: "Dit abonnement fornyes snart – LabourMarket.ai",
        lines: [
          "Hej",
          "Din organisations LabourMarket.ai-abonnement fornyes snart. Fakturaen sendes, når den er udstedt.",
          "Du kan se planen og betalingsmetoden her: {account}",
        ],
      },
      dispute_opened: {
        subject: "Betalte funktioner sat på pause: betalingstvist – LabourMarket.ai",
        lines: [
          "Hej",
          "Der er åbnet en tvist (tilbageførsel) om en betaling for din organisations LabourMarket.ai-abonnement.",
          "Mens tvisten behandles, er de betalte funktioner sat på pause, og organisationen bruger den gratis plan. Intet er slettet: Kun nye tilføjelser ud over den gratis plans grænser afvises.",
          "De betalte funktioner vender automatisk tilbage, hvis tvisten afgøres til din fordel. Hvis tvisten ikke var tilsigtet, så kontakt din bank, eller skriv til os.",
          "Faktureringsindstillinger: {account}",
        ],
      },
      dispute_won: {
        subject: "Betalte funktioner genoprettet – LabourMarket.ai",
        lines: [
          "Hej",
          "Betalingstvisten er afgjort til din fordel. Din organisations betalte funktioner er aktive igen.",
          "Faktureringsindstillinger: {account}",
        ],
      },
      cancellation_scheduled: {
        subject: "Abonnementet er opsagt – LabourMarket.ai",
        lines: [
          "Hej",
          "Vi har modtaget opsigelsen af din organisations LabourMarket.ai-abonnement. De betalte funktioner er aktive til udgangen af den betalte periode, og derefter opkræves der ikke mere.",
          "Intet slettes: Organisationens data, projekter og registreringer bevares. Slutdatoen vises i faktureringsindstillingerne: {account}",
        ],
      },
      subscription_ended: {
        subject: "Abonnementet er ophørt – LabourMarket.ai",
        lines: [
          "Hej",
          "Din organisations LabourMarket.ai-abonnement er ophørt. Organisationen bruger nu den gratis plan, og der opkræves ikke mere.",
          "Intet er slettet: Kun nye tilføjelser ud over den gratis plans grænser afvises. Du kan tegne et nyt abonnement når som helst: {account}",
        ],
      },
      dispute_lost: {
        subject: "Betalingstvist afsluttet: betalte funktioner forbliver på pause – LabourMarket.ai",
        lines: [
          "Hej",
          "Betalingstvisten blev ikke afgjort til fordel for betalingen. De betalte funktioner forbliver på pause, indtil der er foretaget en ny abonnementsbetaling. Intet er slettet.",
          "Faktureringsindstillinger og betalingsmetode: {account}",
        ],
      },
    },
    hold: {
      open: "Der er en betalingstvist (tilbageførsel) i gang om denne organisations abonnement. De betalte funktioner er sat på pause, indtil tvisten afgøres til din fordel. Intet er slettet; kun nye tilføjelser ud over den gratis plans grænser afvises.",
      lost_unpaid: "Betalingstvisten blev ikke afgjort til fordel for betalingen. De betalte funktioner forbliver på pause, indtil der er foretaget en ny abonnementsbetaling. Intet er slettet.",
    },
  },
};

/** A locale the notices are written in, or English for any other code. */
export function billingNoticeLocaleFor(locale: string | null | undefined): BillingNoticeLocale {
  const two = (locale ?? "").trim().toLowerCase().split(/[-_]/)[0] ?? "";
  return BILLING_NOTICE_LOCALES.find((l) => l === two) ?? "en";
}

export type BuiltBillingEmail = { readonly subject: string; readonly text: string };

export function buildBillingNoticeEmail(input: {
  readonly kind: BillingNoticeKind;
  readonly locale: string | null | undefined;
  /** Absolute URL of the account billing page. */
  readonly accountUrl: string;
  /** Stripe's hosted invoice page, already checked (webhook-core safeHostedInvoiceUrl). */
  readonly invoiceUrl: string | null;
  readonly testMode: boolean;
  /** The accepted terms, on the first paid invoice's notice only (M13). */
  readonly terms?: { readonly version: string; readonly sha256: string } | null;
}): BuiltBillingEmail {
  const c = COPY[billingNoticeLocaleFor(input.locale)];
  const e = c.email[input.kind];
  const lines = e.lines
    .filter((l) => input.invoiceUrl !== null || !l.includes("{invoice}"))
    .map((l) => l.replace("{invoice}", input.invoiceUrl ?? "").replace("{account}", input.accountUrl));
  if (input.kind === "payment_succeeded" && input.terms) {
    // Before the closing "billing settings" line.
    lines.splice(Math.max(1, lines.length - 1), 0,
      c.termsLine.replace("{version}", input.terms.version).replace("{sha256}", input.terms.sha256));
  }
  return {
    subject: input.testMode ? `${c.testPrefix} ${e.subject}` : e.subject,
    text: [...lines, c.signOff].join("\n\n"),
  };
}

/** The in-app sentence for a dispute hold, in the page's language. */
export function billingHoldNotice(kind: BillingHoldKind, locale: string | null | undefined): string {
  return COPY[billingNoticeLocaleFor(locale)].hold[kind];
}
