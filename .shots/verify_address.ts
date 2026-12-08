import { parseUsAddress } from "../src/utils/addressParse";
const cases = [
  "1320 Arrow Point Dr, Ste 501, Cedar Park, TX 78613, USA",
  "1320 Arrow Point Dr, Cedar Park, TX 78613",
  "123 Main St, San Jose, California 95128",
  "4500 W Rosecrans Ave, Hawthorne, CA, 90250, United States",
  "1100 N Main St\nSanta Ana, CA 92701",
  "500 E Compton Blvd, Compton CA 90221",
  "2 Park Ave, Apt 4B, New York, NY 10016-5802",
  "just some text",
  "1320 Arrow Point Dr",
];
for (const c of cases) console.log(JSON.stringify(c), "->", JSON.stringify(parseUsAddress(c)));
