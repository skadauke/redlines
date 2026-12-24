// The two-author rows of `two-authors.test.ts` known to end wrong, by why (#2461). Each was
// wrong at the Epic too. A row that ends right is taken out; a row that ends wrong and isn't here
// fails the test.
export const KNOWN: readonly { why: string; rows: readonly string[] }[] = [
  {
    why: "Your second window's tracked key before your letter at a new item's start writes the Return's split again under a new id: after your Undos the item is still split in two.",
    rows: ['ledger-marks-list-last|beforeX|B=ada+tc|A+tc', 'list-item|beforeX|B=ada+tc|A+tc'],
  },
];
