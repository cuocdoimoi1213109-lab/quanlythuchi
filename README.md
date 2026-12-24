# Quản Lý Thu Chi – 6 Hũ (PWA, dùng được trên iOS / Android / PC)

## Cài lên iPhone (iOS)
1. Đưa thư mục này lên một địa chỉ **HTTPS** (bắt buộc để camera + chế độ offline hoạt động):
   - Netlify Drop (https://app.netlify.com/drop): kéo thả thư mục là có link, hoặc
   - GitHub Pages / Cloudflare Pages / Vercel.
2. Mở link bằng **Safari** trên iPhone.
3. Bấm nút Chia sẻ (□↑) → **Thêm vào MH chính** (Add to Home Screen).
4. Mở app từ icon ngoài màn hình chính: chạy toàn màn hình như app thật.

Lần quét đầu cần Internet để tải bộ nhận diện chữ; sau đó được lưu lại để dùng offline.

## Lưu ý iOS
- Dữ liệu lưu trong bộ nhớ Safari/PWA trên máy. Hãy dùng **Lịch sử → Xuất CSV** để sao lưu định kỳ.
- Nếu không dùng app nhiều tuần, iOS có thể dọn dữ liệu web của Safari (không áp dụng khi đã thêm vào MH chính, nhưng vẫn nên sao lưu).

## Chạy thử trên máy tính
`python -m http.server 8000` trong thư mục này, rồi mở http://localhost:8000
