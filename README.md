# Omni Movive — Web Xem Phim Trực Tuyến Tối Giản

Ứng dụng web xem phim trực tuyến tốc độ cao xây dựng bằng **Vite + React + TypeScript + Tailwind CSS v4 + HLS.js**, tự động dò tìm & chuyển đổi mượt mà giữa **8 nguồn phát phim**.

## Tính năng chính
- **8 nguồn phát phim song song**:
  - **2 kho phim & Vietsub Việt Nam**: KKPhim (`phimapi.com`), NguonC (`phim.nguonc.com`) + hỗ trợ thêm domain mirror tùy chỉnh.
  - **6 nguồn phát quốc tế HD/4K** (tự động map theo TMDB/IMDb, mặc định **VidFast**): VidFast, VidSrc.to, VidSrc.me, NontonGo, VidSrc.cc, VidLink.
- **Tự động đo tốc độ & chuyển server nhanh**: Ghi nhớ host HLS lỗi để bỏ qua trong `0ms`, tự chuyển server khi nguồn treo/không phản hồi và có nút đổi server nhanh 1 click.
- **Chặn quảng cáo thông minh**: Cắt đoạn quảng cáo chèn `#EXT-X-DISCONTINUITY` trong luồng HLS `.m3u8`, chặn popup `window.open` ngoài ý muốn và tùy chọn Sandbox cho iframe.
- **Gom phim nhiều phần / nhiều mùa**: Tự động gộp các phần (`Phần 1`, `Phần 2`, `Season 2`...) thành 1 thẻ phim duy nhất và hiển thị thanh chuyển phần ngay trong trang xem phim.
- **Tìm phim theo Tên phim & Diễn viên / Đạo diễn**: Tra cứu danh sách phim theo nghệ sĩ kèm ảnh chân dung thật từ Wikipedia.
- **Tủ phim cá nhân**: Tự động lưu phim đang xem dở (trên cả HLS lẫn VidFast/Embed) và danh sách phim yêu thích trong `localStorage`.
- **Tối ưu hiệu năng & SEO**: Code-splitting riêng trang xem phim, cache API 5 phút + prefetch khi rê chuột, đầy đủ thẻ Meta SEO / Open Graph / Twitter Card / PWA Manifest và logo SVG riêng.

## Chạy dự án
```bash
npm install
npm run dev      # Chạy môi trường phát triển (http://localhost:5173)
npm run build    # Build bản production (dist/)
npm run preview  # Xem trước bản production
```
