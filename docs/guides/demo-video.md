# Kịch bản video demo 6Agents (khoảng 7 phút, không lồng tiếng)

Video chỉ có chữ trên màn hình và nhạc nền, không có giọng đọc. Câu chuyện:
**Nova Team** sắp ra mắt app vào thứ Sáu. **Minh Anh** là trưởng nhóm, **Quốc Bảo**
lo backend, **Khánh Linh** là thành viên mới.

Bản ngắn (khoảng 2 phút 30) lấy cảnh mở đầu, các chương 4, 7, 8 và cảnh kết.

## Chuẩn bị

1. Tạo file `.env.demo` ở thư mục gốc repo (Git bỏ qua file này):

   ```
   AI_ENABLED=true
   DEEPSEEK_API_KEY=
   # Tuỳ chọn. Thiếu ba dòng này thì bỏ phần gửi file và avatar:
   CLOUDINARY_CLOUD_NAME=
   CLOUDINARY_API_KEY=
   CLOUDINARY_API_SECRET=
   ```

2. Mở Docker Desktop, rồi dựng stack demo. Stack này dùng database riêng, không đụng
   Supabase:

   ```powershell
   docker compose -f docker-compose.yml -f docker-compose.demo.yml up -d --build --wait
   ```

3. Seed lại **trước mỗi lần quay**:

   ```powershell
   docker compose -f docker-compose.yml -f docker-compose.demo.yml exec backend python /scripts/seed_demo.py
   ```

   Lệnh seed làm những việc sau:
   - Xoá mọi workspace do người demo sở hữu, rồi tạo lại Nova Team.
   - Xoá tài khoản Khánh Linh.
   - Trả lại mật khẩu, tên và avatar cho người demo.
   - Xoá hết email trong Mailpit.

   Email và mật khẩu ở đầu file `backend/scripts/seed_demo.py`. Linh dùng cùng mật
   khẩu đó khi đăng ký.

4. Seed xong mới mở trình duyệt. Hai địa chỉ khác nhau nên đăng nhập được hai người
   cùng lúc.

   | Cửa sổ | Địa chỉ | Dùng cho |
   | --- | --- | --- |
   | A (trái) | `http://localhost:5173` | Minh Anh |
   | B (phải) | `http://127.0.0.1:5173` | Khánh Linh, sau đó Quốc Bảo |
   | Tab Mailpit | `http://localhost:8025` | Hộp thư nhận email mời và email đặt lại mật khẩu |

## Dữ liệu có sẵn

- **Kênh:**
  - `thông-báo`: kênh announcement.
  - `trò-chuyện`.
  - `tuyển-dụng`: Minh Anh **chưa** tham gia, để demo tham gia kênh.
  - `ra-mắt-app`: kênh chính, có 3 task.
  - `thiết-kế`.
  - `ban-quản-lý`: kênh private.
- **Tin nhắn trong `ra-mắt-app`:**
  - Có thread, emoji, một tin "đã sửa".
  - Có quyết định, việc còn mở và câu hỏi chưa ai trả lời, đủ cho AI tóm tắt.
- **Tin nhắn riêng:** Minh Anh với Thu Hà; nhóm Minh Anh, Thu Hà và Hoàng Long.

## Kịch bản

Cột **Chữ** là dòng chữ chèn lúc dựng video. Cột **Zoom** là chỗ cần phóng to.

| # | Thời gian | Thao tác | Chữ | Zoom |
| --- | --- | --- | --- | --- |
| 0 | 0:00–0:20 | Cảnh mở đầu: chèn sẵn 4 giây kết quả AI tóm tắt (lấy từ chương 8), rồi landing page `localhost:5173` | "Nghỉ 3 ngày, đọc lại 30 tin nhắn trong 5 giây?" → logo, "6Agents: chat, công việc và AI cho team" | Bản tóm tắt |
| 1 | 0:20–1:00 | B: **Create account** cho Khánh Linh. A: **Forgot password?** với tài khoản Hoàng Long → tab Mailpit → mở email → đặt mật khẩu mới. A: đăng nhập Minh Anh | "1. Tài khoản" · "Đăng ký trong 10 giây" · "Quên mật khẩu? Đặt lại qua email" | Form đăng ký; email trong Mailpit |
| 2 | 1:00–1:55 | A: **All workspaces** → menu ··· (đặt mặc định) → **Create workspace** (tạo nhanh rồi quay lại Nova Team) → **View members** → mời `linh@nova.example.com`. Mailpit → mở link ở B → **Accept invitation**. A: đổi vai trò Thu Hà thành Admin | "2. Workspace" · "Mời đồng đội qua email" · "Phân quyền Owner / Admin / Member" | Ô mời; nút Accept; menu vai trò |
| 3 | 1:55–2:55 | A: sidebar có nhóm kênh → **Browse public channels** → tham gia `tuyển-dụng` → **Create channel** (private) → **Channel actions**: đổi topic, xem thành viên, thêm Linh → mở `thông-báo` cho thấy chỉ Owner/Admin được đăng | "3. Kênh" · "Public, Private, Announcement" · "Tìm và tham gia kênh" | Danh sách kênh; nhãn Private / Announcement |
| 4 | 2:55–4:25 | B đăng xuất, đăng nhập Quốc Bảo. Cả hai mở `ra-mắt-app`. A gõ chậm, B thấy "đang gõ". A gửi `@Quốc Bảo viết giúp hướng dẫn cài Nova trên Android và iOS, xong trước 17h thứ Năm nhé`. B mở **Notifications** → **Open message** → thả 👍 → **Reply**. A sửa một tin, xoá một tin, **View reactions**, tìm "server" | "4. Chat realtime" · "Đang gõ… hiện ngay" · "@nhắc tên, thông báo tức thì" · "Thread, emoji, sửa, xoá" · "Tìm kiếm tin nhắn" | Dòng đang gõ; chuông thông báo; thread; kết quả tìm kiếm |
| 5 | 4:25–4:45 | *(Chỉ khi có Cloudinary)* A gửi một ảnh PNG kèm tin nhắn, mở xem trước | "Gửi ảnh và tài liệu" | Ảnh xem trước |
| 6 | 4:45–5:15 | A: **Direct messages** → chat với Thu Hà → nhóm ba người → **New message** để chỉ cách bắt đầu | "5. Tin nhắn riêng" · "1-1 hoặc nhóm đến 9 người" | Danh sách hội thoại |
| 7 | 5:15–5:50 | A ở `ra-mắt-app`: bảng **Tasks** → **Add task** → **Edit** → kéo thả task giữa các cột | "6. Quản lý công việc" · "Kanban ngay trong kênh" | Thẻ task lúc kéo |
| 8 | 5:50–6:45 | A: **Summarize channel** → **Last 3 days** → **Generate summary** (cắt đoạn chờ). Sau đó **Suggest task** ở tin nhắc Bảo → sửa tiêu đề → **Create task** → kéo sang **In progress** | "7. AI" · "Tóm tắt: quyết định, việc còn mở, câu hỏi chưa trả lời" · "Biến tin nhắn thành task" · "AI soạn nháp, bạn quyết định" | Ba mục tóm tắt; form gợi ý task; task mới |
| 9 | 6:45–7:00 | A: **My profile** → đổi tên (và avatar nếu có Cloudinary) → **Save changes** | "8. Hồ sơ cá nhân" | Tên mới |
| 10 | 7:00–7:15 | Logo, tóm tắt tính năng, tên nhóm | "6Agents: chat, công việc và AI trong một workspace" | |

Bản tóm tắt AI nên có các ý sau (câu chữ mỗi lần sẽ khác):

| Mục | Nội dung |
| --- | --- |
| Decisions made | Ra mắt 9h sáng thứ Sáu; banner xanh đậm; miễn phí tuần đầu cho 100 người |
| Open tasks | Ảnh App Store; nâng cấp server; test Android cũ; hướng dẫn cài đặt |
| Unanswered questions | Ai viết chính sách bảo mật; giới hạn mã mời; ai trực khi server sập |

## Nếu có sự cố

- **Không thấy nút AI:** kiểm tra key trong `.env.demo`, chạy lại lệnh ở bước 2 rồi
  tải lại trang.
- **AI báo quá giới hạn:** mỗi người 5 lượt gọi mỗi phút; chờ một phút.
- **Gửi lời mời báo quá giới hạn:** chờ 15 phút, hoặc dựng lại stack để reset bộ đếm.
- **Kênh báo unavailable:** bạn vừa seed lại; quay về **All workspaces**.
- **Bảng task ở cửa sổ kia không đổi:** bảng task chưa cập nhật realtime, hãy quay ở
  một cửa sổ.
- **Nút Delete tràn khỏi thẻ task ở màn hình 1440px:** lỗi đã biết. Đặt khung zoom
  sao cho không lộ.

Dọn stack và toàn bộ dữ liệu demo:

```powershell
docker compose -f docker-compose.yml -f docker-compose.demo.yml down -v
```
