// Three fictional case files used for practice. All names, places and numbers
// are invented for training purposes.

export type SampleCase = {
  id: string;
  title: string;
  blurb: string;
  charges: string;
  difficulty: "Beginner" | "Intermediate" | "Advanced";
  text: string;
};

export const SAMPLE_CASES: SampleCase[] = [
  {
    id: "state-v-bilal",
    title: "The State vs. Bilal Ahmed",
    blurb:
      "Mobile phone and wallet stolen from a parked car on Tariq Road. Phone traced by IMEI to a repair shop.",
    charges: "PPC 379, 411",
    difficulty: "Beginner",
    text: `THE STATE vs. BILAL AHMED (and Naveed Akhtar)
Court of the Judicial Magistrate, Karachi East (simulated moot case file)

FIRST INFORMATION REPORT
FIR No. 412/2026, Police Station Ferozabad, Karachi.
Date and time of report: 15 September 2026, 11:50 PM.
Date and time of occurrence: 15 September 2026, at about 9:40 PM.
Offences: Sections 379 and 411 PPC.
Complainant: Usman Raza, son of Ghulam Raza, aged 34, resident of PECHS Block 2, Karachi.

Statement of complainant: "I parked my Suzuki Cultus outside Al-Habib Garments on Tariq Road at about 9:30 PM and went inside to shop. I left my Samsung Galaxy S24 phone and my brown leather wallet containing Rs. 18,000, my CNIC and an ATM card on the front passenger seat. I forgot to lock the passenger door. When I returned at about 9:50 PM the phone and wallet were missing. The building chowkidar Gul Khan told me he saw a young man in a black jacket open the passenger door and walk quickly towards Shahrah-e-Quaideen. I request legal action against the unknown person."

STATEMENT OF WITNESS UNDER SECTION 161 CrPC
Gul Khan, chowkidar of Al-Habib Garments building, recorded on 18 September 2026 (three days after the incident): "At about 9:40 PM I was sitting on my chair at the building gate, about 30 feet from the car. The street light was on. I saw a young man about 25 years old, thin, wearing a black jacket, open the front door of a white Cultus, take something and walk away fast. I did not see his face fully because he had his back to me for most of the time, but I saw the side of his face. I can identify him if I see him again." On 19 September 2026 Gul Khan was called to Police Station Ferozabad, where he pointed out the accused Bilal Ahmed, who was sitting in the lock-up, as the same man. No identification parade before a Magistrate was held.

TRACING AND ARREST
The complainant gave the IMEI number of the phone from its box. The IT cell traced the IMEI to a new SIM in the name of Naveed Akhtar, owner of "Naveed Mobile Repair", Saddar. On 18 September 2026 police raided the shop and recovered the phone. Naveed Akhtar stated: "On 16 September a young man named Bilal, who has sold me used phones twice before, sold me this phone for Rs. 22,000 saying it was his own and that he needed money for his mother's treatment. He did not have the box or receipt. I wrote his name and number in my register." The market value of the phone is about Rs. 160,000.

RECOVERY MEMO
On 19 September 2026 the accused Bilal Ahmed was arrested from his house in Lines Area. The memo of arrest records a cash amount of Rs. 6,500 recovered from his pocket. The wallet, the CNIC and the ATM card have not been recovered. The arrest and recovery memos are witnessed by ASI Tariq Mehmood and Constable Asif only. The memo notes: "Private persons of the locality refused to become witnesses."

STATEMENT OF ACCUSED TO POLICE
The Investigating Officer, SI Rashid Ali, wrote in the case diary: "During interrogation in custody, accused Bilal Ahmed confessed that he took the phone and wallet from the car and sold the phone to Naveed." No confession was recorded before a Magistrate under section 164 CrPC.

OTHER INVESTIGATION NOTES
A CCTV camera is installed at the shop next door (Rehman Shoes). The Investigating Officer's diary says: "CCTV footage requested; shop owner said the DVR overwrites after 7 days." No footage is on record. The accused Bilal Ahmed, aged 24, is a motorcycle mechanic with no previous convictions. In his statement he says: "I was at my cousin's wedding mehndi in Lines Area from 8 PM to 1 AM on 15 September. I have sold phones to Naveed before because I buy and sell used phones as side business. I bought this phone from a man at Saddar market on 16 September and sold it the same day to Naveed." His cousin Kashif is ready to give evidence about the mehndi.

CHARGE
Accused Bilal Ahmed is charged under section 379 PPC (theft). Co-accused Naveed Akhtar is charged under section 411 PPC (dishonestly receiving stolen property).`,
  },
  {
    id: "state-v-kamran",
    title: "The State vs. Kamran Ali & Shahid Hussain",
    blurb:
      "Night-time house-break in Gulshan-e-Iqbal while the family was at a wedding. Gold and cash stolen; a fingerprint and a former driver.",
    charges: "PPC 457, 380, 34",
    difficulty: "Intermediate",
    text: `THE STATE vs. KAMRAN ALI and SHAHID HUSSAIN
Court of the Additional Sessions Judge, Karachi East (simulated moot case file)

FIRST INFORMATION REPORT
FIR No. 288/2026, Police Station Gulshan-e-Iqbal, Karachi.
Date and time of report: 7 October 2026, 2:15 AM.
Date and time of occurrence: night between 6 and 7 October 2026, between 8:00 PM and 1:30 AM.
Offences: Sections 457, 380 and 34 PPC.
Complainant: Mrs. Sadia Farooq, wife of Farooq Ahmed, resident of House B-117, Block 13-D, Gulshan-e-Iqbal.

Statement of complainant: "On 6 October at about 8 PM my whole family went to my nephew's wedding at a marquee on Rashid Minhas Road. We locked the main gate and the front door. When we came back at about 1:30 AM the front door lock was broken and the bedroom almirah was open. Gold jewellery (two bangles, one necklace set and two pairs of earrings, about 9 tola) and cash of Rs. 85,000 were missing. I suspect our former driver Shahid Hussain, whom we dismissed two months ago for taking the car without permission. He knew our routine and knew where the almirah key was kept."

FORENSIC REPORT
The crime scene unit lifted three chance fingerprints from the almirah door on 7 October 2026. The fingerprint bureau report dated 20 October 2026 says one print matches the right thumb of Kamran Ali, aged 29, who has a previous FIR for theft in 2023 (case ended in acquittal). The other two prints were smudged and could not be compared. No prints of Shahid Hussain were found.

ARREST AND RECOVERY
Kamran Ali was arrested on 21 October 2026. According to the recovery memo dated 23 October 2026, while in police custody Kamran Ali led the police party to a room on the roof of his house in Korangi and pointed out a plastic bag hidden under a water tank, from which one gold bangle and one pair of earrings were recovered. The complainant later identified them as hers by a scratch mark and her initials "SF" engraved inside the bangle. The recovery memo is witnessed by two police officials and one neighbour, Mr. Akbar Shah. The rest of the jewellery and the cash were not recovered.

STATEMENT OF CO-ACCUSED
In police custody Kamran Ali stated to the Investigating Officer that Shahid Hussain had given him the information about the house and the hidden almirah key and had kept watch outside on a motorcycle. This statement was not recorded before a Magistrate.

CALL DATA RECORDS
CDR analysis shows that mobile numbers registered in the names of both accused were connected to cell towers covering Gulshan-e-Iqbal Block 13 between 10:40 PM and 11:55 PM on 6 October 2026. The tower covers an area of about 2 kilometres, including a busy commercial area. There is no record of any call between the two accused on that night, but they called each other 14 times in the previous week.

DEFENCE VERSION
Shahid Hussain, aged 32, says: "I was at my sister's house in Korangi No. 5 that night for dinner and slept there. I know Kamran because we both drove rickshaws in the past. I was dismissed by the complainant's husband after an argument and he threatened to teach me a lesson." His sister and brother-in-law have given affidavits supporting the alibi. Shahid Hussain's mobile phone, he says, was used by his nephew that evening.
Kamran Ali says the recovered bangle and earrings were planted, that he was kept in custody for two days before the formal arrest, and that his fingerprint could have been on the almirah because he visited the house in August 2026 to repair the air conditioner, which the complainant denies. Kamran Ali works as an AC mechanic.

CHARGE
Both accused are charged under sections 457 and 380 read with section 34 PPC.`,
  },
  {
    id: "state-v-farah",
    title: "The State vs. Farah Siddiqui",
    blurb:
      "Fake Dubai job offers. Three applicants paid Rs. 350,000 each against forged offer letters. Was she the mastermind or just an employee?",
    charges: "PPC 420, 468, 471",
    difficulty: "Advanced",
    text: `THE STATE vs. FARAH SIDDIQUI
Court of the Additional Sessions Judge, Karachi South (simulated moot case file)

FIRST INFORMATION REPORT
FIR No. 97/2026, Police Station Artillery Maidan, Karachi.
Date of report: 2 August 2026.
Period of occurrence: March to June 2026.
Offences: Sections 420, 468 and 471 PPC.
Complainant: Zeeshan Haider, son of Ali Haider, aged 27, resident of Hyderabad.

Statement of complainant: "In March 2026 I saw a Facebook advertisement by 'Al-Noor Overseas Careers' for warehouse jobs in Dubai with a salary of AED 3,500. I visited their office on the 3rd floor of Saima Trade Centre, I. I. Chundrigar Road. A lady who introduced herself as Farah Siddiqui, Manager, interviewed me and said the visa and ticket cost Rs. 350,000. I paid Rs. 150,000 in cash at the office (she gave me a receipt signed by her) and Rs. 200,000 by bank transfer to an account in the name of 'Farah Siddiqui' at a private bank. On 10 May she gave me an offer letter from 'Emirates Logix Warehousing LLC'. The flight date kept being postponed. In July the office was locked. Two other men from my area, Waqas and Hamza, paid the same amount."

DOCUMENTS ON RECORD
1. Three offer letters on the letterhead of "Emirates Logix Warehousing LLC", Dubai. A letter from the company's verified email, obtained by the complainant, says: "We have no record of these candidates; this letter is not issued by us and the signature does not belong to any of our officers."
2. Cash receipt of Rs. 150,000 on "Al-Noor Overseas Careers" paper, signed "Farah S., Manager".
3. Bank statement showing transfers of Rs. 200,000 (Zeeshan), Rs. 350,000 (Waqas) and Rs. 350,000 (Hamza) into the account of Farah Siddiqui between April and May 2026, and transfers of Rs. 700,000 from her account to an account in the name of "Imran Baig" within a few days of each deposit.
4. WhatsApp chat between the complainant and Farah Siddiqui, in which she writes on 3 June 2026: "Sir, don't worry, your protector stamp is in process, Imran sahib is handling it, flight next week inshallah."
5. The Bureau of Emigration has confirmed that "Al-Noor Overseas Careers" holds no overseas employment promoter licence.

STATEMENT OF ACCUSED
Farah Siddiqui, aged 31, holds an MBA and says: "I was hired in January 2026 by Imran Baig, the owner of Al-Noor Overseas Careers, as office manager on a salary of Rs. 60,000. Imran sahib told me that the company account was under process, so he asked me to receive client payments in my personal account and transfer them to him, which I did, keeping nothing. I believed the offer letters were genuine because Imran sahib gave them to me in sealed envelopes. I have never been to Dubai and I did not make any letter. In July Imran sahib stopped answering and the landlord locked the office for unpaid rent. I am also a victim; my last two months of salary were not paid." She refunded Rs. 100,000 to Hamza in July 2026 "out of my own pocket, because I felt responsible".

INVESTIGATION NOTES
Imran Baig is absconding; proclamation proceedings are pending. The office tenancy agreement is in Imran Baig's name. No forensic handwriting examination of the signatures on the offer letters has been done. A laptop recovered from the office contains editable Word files of the "Emirates Logix" letterhead; the laptop's user account is named "Farah". Office peon Saleem states that "Madam Farah used that laptop daily, but Imran sahib also used it in the evenings."

CHARGE
The accused Farah Siddiqui is charged under sections 420, 468 and 471 PPC.`,
  },
];

export function getSampleCase(id: string) {
  return SAMPLE_CASES.find((c) => c.id === id);
}
