// Ready-made Auto DM texts, picked in "Automation baru". Links we cannot know stay empty, so the form asks for them.
import type { Automation } from "../../supabase/functions/ig-webhook/autodm";
import { LEAD_DEFAULTS } from "../../supabase/functions/ig-webhook/lead.ts";

export type DmTemplate = { id: string; label: string; fields: Pick<Automation, "name" | "keywords" | "public_replies" | "opening" | "button_label" | "require_follow" | "follow_prompt" | "follow_button" | "link_message" | "link_label" | "link_url" | "choices" | "lead"> };
const SHOWCASE = "https://showcase.forior.id", wa = (text: string) => `https://wa.me/6281542048268?text=${encodeURIComponent(text)}`;
const follow = { follow_prompt: "Sedikit lagi! Follow akun ini dulu ya, lalu tekan tombol di bawah 👇", follow_button: "Sudah follow" };

const corp = "Ini pricelist foto dan video properti FORIOR.\n\nCatatan: harga ini untuk rumah, apartemen, villa, kos, dan properti sejenis. Untuk hotel, resort, atau properti luxury harganya berbeda, kabari kami di sini ya.";
const home = (label: string, also: string, other = false) => ({ label, also, other, message: corp, link_label: "Buka pricelist", link_url: "" });
/** Prices, portfolio and booking go to people who are ready to buy: no follow gate there, only on free material. */
export const DM_TEMPLATES: Record<"business" | "personal", DmTemplate[]> = {
  business: [
    { id: "pricelist", label: "Pricelist", fields: { ...follow, name: "Pricelist foto properti", keywords: ["PRICELIST", "HARGA"], require_follow: false,
      public_replies: ["Pricelist-nya sudah kami kirim ke DM ya, Kak 📩", "Sudah masuk DM ya, Kak. Cek folder Requests kalau belum kelihatan 🙌", "Cek DM ya, Kak. Kalau ada yang mau ditanyakan, langsung balas di sana 😊"],
      opening: "Hai {nama}! Terima kasih sudah tertarik dengan jasa foto properti FORIOR 🙏\n\nBiar pricelist-nya pas, propertinya apa ya? Pilih salah satu di bawah.", button_label: "Lihat harga",
      link_message: corp, link_label: "Buka pricelist", link_url: "",
      lead: { ...LEAD_DEFAULTS },
      choices: [home("Rumah", "kost, kos, kosan, coliving, co living, ruko, townhouse, cluster", true), home("Apartemen", "apartment, apart, apt, kondominium, studio"), home("Villa", "vila, homestay, guest house, guesthouse, glamping"), { label: "Hotel", also: "resort, hostel, boutique, ballroom", link_label: "Chat WhatsApp", link_url: wa("Halo FORIOR, saya dari Instagram. Saya mau minta pricelist untuk hotel."),
        message: "Siap! Untuk hotel, resort, dan properti luxury kami punya paket khusus. Tim kami bantu pilihkan ya." }] } },
    { id: "portfolio", label: "Portofolio", fields: { ...follow, name: "Portofolio FORIOR", keywords: ["PORTO", "PORTOFOLIO"], require_follow: false,
      public_replies: ["Portofolionya sudah kami kirim ke DM ya, Kak 📩", "Sudah meluncur ke DM, Kak. Selamat melihat-lihat 🙌", "Cek DM ya, Kak. Ada villa, apartemen, hotel, sampai resto 📸"],
      opening: "Hai {nama}! Terima kasih sudah mampir ke FORIOR 🙏\n\nTekan tombol di bawah untuk melihat hasil foto kami: villa, apartemen, hotel, sampai resto.", button_label: "Lihat hasil foto",
      link_message: "Ini portofolio lengkap FORIOR.\n\nKalau ada gaya foto yang cocok dengan properti Kakak, kirim saja nama project-nya di sini ya.", link_label: "Buka portofolio", link_url: SHOWCASE } },
    { id: "booking", label: "Konsultasi & booking", fields: { ...follow, name: "Konsultasi dan booking", keywords: ["BOOKING", "JADWAL", "KONSULTASI"], require_follow: false,
      public_replies: ["Sudah kami kirim ke DM ya, Kak. Yuk ngobrol soal propertinya 📩", "Cek DM ya, Kak. Kami bantu cek jadwalnya 🙌"],
      opening: "Hai {nama}! Siap, kami bantu untuk pemotretan propertinya 📸\n\nTekan tombol di bawah untuk terhubung dengan tim FORIOR.", button_label: "Hubungi tim",
      link_message: "Ngobrol langsung dengan tim FORIOR di WhatsApp ya.\n\nSupaya cepat, siapkan jenis properti, lokasi, dan tanggal yang diinginkan.", link_label: "Chat WhatsApp", link_url: wa("Halo FORIOR, saya dari Instagram. Saya mau konsultasi pemotretan properti.") } }
  ],
  personal: [
    { id: "checklist", label: "Checklist / materi gratis", fields: { ...follow, name: "Checklist foto properti", keywords: ["CHECKLIST"], require_follow: true,
      public_replies: ["Udah aku kirim ke DM ya 📩", "Cek DM ya, semoga kepakai 🙌", "Meluncur ke DM. Kalau belum kelihatan, cek folder Requests ya"],
      opening: "Hai {nama}! Makasih udah komen 🙏\n\nIni checklist yang biasa aku pakai sebelum motret properti. Tekan tombol di bawah ya.", button_label: "Kirim materinya",
      follow_prompt: "Satu langkah lagi! Follow aku dulu ya, soalnya materi seperti ini rutin aku bagikan di sini. Habis itu tekan tombol di bawah 👇", follow_button: "Sudah follow",
      link_message: "Ini checklist-nya. Simpan ya, dan coba dipakai di properti kamu.\n\nKalau ada bagian yang bingung, balas aja chat ini.", link_label: "Buka checklist", link_url: "" } },
    { id: "portfolio", label: "Portofolio", fields: { ...follow, name: "Portofolio Alvian", keywords: ["PORTO", "PORTOFOLIO"], require_follow: false,
      public_replies: ["Udah aku kirim ke DM ya 📩", "Cek DM ya, selamat lihat-lihat 📸"],
      opening: "Hai {nama}! Makasih udah mampir 🙏\n\nMau lihat project foto interior dan arsitektur yang aku kerjakan bareng tim FORIOR? Tekan tombol di bawah ya.", button_label: "Lihat hasil foto",
      link_message: "Ini kumpulan project-nya. Favorit kamu yang mana? Balas di sini ya, aku penasaran 😄", link_label: "Buka portofolio", link_url: SHOWCASE } },
    { id: "consult", label: "Konsultasi jasa foto", fields: { ...follow, name: "Konsultasi jasa foto", keywords: ["KONSUL", "KONSULTASI"], require_follow: false,
      public_replies: ["Udah aku kirim ke DM ya, yuk ngobrol 📩", "Cek DM ya 🙌"],
      opening: "Hai {nama}! Punya properti yang mau difoto? 📸\n\nTekan tombol di bawah, nanti aku dan tim FORIOR bantu dari konsep sampai hasil akhirnya.", button_label: "Mulai ngobrol",
      link_message: "Chat tim FORIOR di WhatsApp ya. Ceritakan jenis properti, lokasi, dan mau dipakai untuk apa fotonya.", link_label: "Chat WhatsApp", link_url: wa("Halo FORIOR, saya dari Instagram Alvian. Saya mau konsultasi foto properti.") } }
  ]
};
