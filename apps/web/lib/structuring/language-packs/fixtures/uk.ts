import type { LanguageFixtures } from "../types";

/**
 * UK phrase fixtures — realistic Ukrainian worker sentences covering the
 * owner's 15 mandatory phrase families, in both masculine and feminine past
 * tense (the forms a journal entry is written in). Every expectation measured
 * against the recognizer with ONLY local dictionaries (offline), then pinned.
 *
 * Deliberately NOT pinned (see uk.ts header): sentences with "посада" /
 * "садок" / "складний" / "складав", where RU base-lexicon needles ("сад",
 * "склад") currently fire on Ukrainian words. A pack can only add needles;
 * that fix belongs to the base lexicon.
 */
export const UK_FIXTURES: LanguageFixtures = {
  language: "uk",
  phrases: [
    { text: "Працював на складі і складав палети.", expects: ["warehouse-operations", "pallet-handling"] },
    { text: "Працювала на складі, пакувала товари.", expects: ["warehouse-operations", "packaging"] },
    { text: "Прибирала офіс і мила вікна.", expects: ["cleaning-services", "window-cleaning"] },
    { text: "Збирав замовлення і сканував товари.", expects: ["order-picking", "barcode-scanning"] },
    { text: "Працював водієм і перевозив вантажі.", expects: ["driving", "cargo-transport"] },
    { text: "Працювала на касі та обслуговувала клієнтів.", expects: ["cashier", "customer-service"] },
    { text: "Вводила дані та працювала в Excel.", expects: ["data-entry", "office-software"] },
    { text: "Виставляла рахунки і сортувала документи.", expects: ["bookkeeping", "document-handling"] },
    { text: "Готувала їжу на кухні та мила посуд.", expects: ["cooking", "dishwashing"] },
    { text: "Прала білизну і прасувала сорочки.", expects: ["laundry"] },
    { text: "Працював у саду, косив траву і садив дерева.", expects: ["gardening"] },
    { text: "Програмував сайт і виправляв помилки в коді.", expects: ["programming"] },
    { text: "Збирав меблі та користувався електроінструментом.", expects: ["furniture-fitting"], forbids: ["electrical-install"] },
    { text: "Мурував стіни з цегли і мішав розчин.", expects: ["bricklaying"] },
    { text: "Ремонтував автомобілі в автосервісі.", expects: ["auto-repair"] },
    { text: "Стригла волосся клієнтам у перукарні.", expects: ["hairdressing"] },
    { text: "Проводила співбесіди та займалася підбором персоналу.", expects: ["recruitment"] },
    { text: "Працювала на рецепції і відповідала на дзвінки.", expects: ["reception", "call-centre"] },
    { text: "Встановлював сцену для концерту.", expects: ["event-setup"] },
    { text: "Доглядала за дитиною після школи.", expects: ["childcare"] },
    { text: "Доглядала за літньою жінкою.", expects: ["elderly-care"] },
    { text: "Пекла хліб у пекарні.", expects: ["baking"] },
    { text: "Працював на навантажувачі на складі.", expects: ["forklift-operation", "warehouse-operations"] },
    { text: "Клав плитку у ванній і штукатурив стіни.", expects: ["tiling", "plastering"] },
    { text: "Варив каву в кав'ярні.", expects: ["barista-work"] },
    { text: "Працювала офіціанткою і обслуговувала столики.", expects: ["waiting-tables"] },
    { text: "Презентував проєкт, написав звіт і командна робота була важливою.", expects: ["presenting", "report-writing", "teamwork"] },
  ],
  falsePositives: [
    // Worker-side interview is NOT recruitment work.
    { text: "Був на співбесіді щодо роботи.", forbids: ["recruitment"] },
    // LEARNING ("навчився") is not teaching work.
    { text: "Навчився працювати на новому верстаті.", forbids: ["teaching"] },
    // Watching a cooking programme is neither cooking nor programming work.
    { text: "Дивився програму про кулінарію.", forbids: ["cooking", "programming"] },
    // Power tools alone are not electrical installation (context guard).
    { text: "Користувався електроінструментом на дачі.", forbids: ["electrical-install"] },
    // "заварював" (brewed tea) must never read as welding ("зварюв").
    { text: "Заварював чай колегам.", forbids: ["welding-blueprint"] },
    // "демонтаж" contains "монтаж" — assembly needles are object-anchored.
    { text: "Демонтаж старих стелажів.", forbids: ["assembly-work"] },
    // "формуляр" (form) contains "муляр" — bricklaying is anchored.
    { text: "Заповнював формуляр у банку.", forbids: ["bricklaying"] },
    // A private phone call is not call-centre/customer-service work.
    { text: "Розмовляв з другом по телефону.", forbids: ["call-centre", "customer-service"] },
    // Hair colouring ("фарбувала волосся") is not wall painting.
    { text: "Фарбувала волосся клієнтці.", forbids: ["painting"] },
    // "підготував звіт" contains "готував" — cooking is anchored to food.
    { text: "Підготував звіт для керівника.", forbids: ["cooking"] },
    // "перекладав плитку" (re-laid tiles) is not translation work.
    { text: "Перекладав плитку у ванній.", forbids: ["translation"] },
    // "половина" (half) must never brush a weeding stem.
    { text: "Половина дня пішла на дорогу.", forbids: ["gardening"] },
  ],
};
