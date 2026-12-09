# Kịch bản quay video demo (khoảng 2 phút 30)

Câu chuyện: **Nova Team** sắp ra mắt app vào thứ Sáu. **Minh Anh** là trưởng nhóm,
**Quốc Bảo** lo backend. Cả nhóm bàn việc trong kênh `ra-mắt-app`; AI tóm tắt lại
và biến tin nhắn thành task.

## Chuẩn bị

1. Dán DeepSeek API key vào `.env.demo` (Git bỏ qua file này). Thiếu key thì hai
   nút AI không hiện:

   ```
   AI_ENABLED=true
   DEEPSEEK_API_KEY=
   ```

2. Mở Docker Desktop, chạy stack demo. Stack này có database riêng, không dùng
   Supabase và không dùng chung database dev:

   ```powershell
   docker compose -f docker-compose.yml -f docker-compose.demo.yml up -d --build --wait
   ```

3. Seed dữ liệu. Chạy lại **trước mỗi lần quay** để xoá mọi thứ đã bấm thử:

   ```powershell
   docker compose -f docker-compose.yml -f docker-compose.demo.yml exec backend python /scripts/seed_demo.py
   ```

4. Seed xong mới mở hai cửa sổ cạnh nhau. Hai địa chỉ khác nhau nên đăng nhập được
   hai người cùng lúc trong một trình duyệt. Tài khoản nằm ở đầu file
   `backend/scripts/seed_demo.py`.

   | Cửa sổ | Địa chỉ | Người | Để sẵn ở |
   | --- | --- | --- | --- |
   | A (chính) | `http://localhost:5173/login` | Minh Anh | trang đăng nhập |
   | B | `http://127.0.0.1:5173/login` | Quốc Bảo | trang Channels, chưa chọn kênh |

5. Để máy ở chế độ sáng, tắt thông báo, bấm thử AI một lần rồi seed lại.

## Kịch bản

### Cảnh 1. Mở đầu (0:00–0:15) · cửa sổ A

- **Làm:** đăng nhập Minh Anh.
- **Nói:** "Làm việc nhóm, tin nhắn thì trôi, việc thì quên. 6Agents gom chat, công
  việc và AI vào một chỗ."

### Cảnh 2. Kênh (0:15–0:30) · cửa sổ A

- **Làm:** rê chuột qua sidebar: `thông-báo`, `ra-mắt-app`, `ban-quản-lý`. Bấm
  `ra-mắt-app`.
- **Nói:** "Mỗi chủ đề một kênh: kênh thông báo, kênh dự án, và kênh riêng tư chỉ
  người trong cuộc mới thấy."

### Cảnh 3. Chat realtime (0:30–1:05) · A và B cạnh nhau

- **Làm:**
  1. A cuộn xuống ô Message, gõ `@Qu`, nhấn Enter để chọn Quốc Bảo.
  2. Dán tiếp rồi nhấn Enter:

     ```
     viết giúp hướng dẫn cài Nova trên Android và iOS, xong trước 17h thứ Năm nhé
     ```

  3. B thấy **Notifications (1)** → bấm vào → **Open message**.
  4. B bấm **Add reaction** chọn 👍, rồi **Reply**: `Ok, mình nhận!`
- **Nói:** "Minh Anh nhắc Bảo, Bảo nhận thông báo ngay, bấm vào là tới đúng tin
  nhắn. Tất cả realtime, không cần tải lại trang."

### Cảnh 4. AI tóm tắt kênh (1:05–1:35) · cửa sổ A

- **Làm:** bấm **Summarize channel** → **Last 3 days** → **Generate summary**. Cắt
  bỏ đoạn chờ. Dừng 3–4 giây ở kết quả.
- **Nói:** "Nghỉ vài hôm, quay lại thấy cả đống tin nhắn? AI đọc giúp: đã chốt gì,
  việc nào còn mở, câu hỏi nào chưa ai trả lời."

Dữ liệu được viết để AI có thể rút ra (câu chữ mỗi lần sẽ khác):

| Mục | Nội dung |
| --- | --- |
| Decisions made | Ra mắt 9h sáng thứ Sáu; banner xanh đậm; miễn phí tuần đầu cho 100 người |
| Open tasks | Ảnh App Store; nâng cấp server; test Android cũ; hướng dẫn cài đặt |
| Unanswered questions | Ai viết chính sách bảo mật; giới hạn mã mời; ai trực khi server sập |

Điểm hay để nói thêm: lỗi trừ tiền hai lần đã sửa xong nên không còn là việc mở.

### Cảnh 5. AI tạo task (1:35–2:15) · cửa sổ A

- **Làm:**
  1. Ở tin nhắn vừa nhắc Bảo, bấm **Suggest task**.
  2. Chờ AI điền, sửa nhẹ tiêu đề, bấm **Create task**.
  3. Cuộn lên bảng Tasks, kéo task mới từ **To do** sang **In progress**.
- **Nói:** "Tin nhắn giao việc thành task chỉ với một cú bấm. AI chỉ soạn nháp, con
  người mới là người quyết định."

### Cảnh 6. Kết (2:15–2:30) · cửa sổ A

- **Làm:** bấm **Direct messages**, mở cuộc trò chuyện với Thu Hà, dừng hình.
- **Nói:** "Chat, công việc và AI trong một workspace. Đó là 6Agents."

## Nếu có sự cố

- **Không thấy nút AI:** kiểm tra key trong `.env.demo`, chạy lại lệnh ở bước 2 rồi
  tải lại trang.
- **AI báo quá giới hạn:** mỗi người 5 lượt gọi mỗi phút; chờ một phút.
- **Kênh báo unavailable:** bạn vừa seed lại; quay về **All workspaces**.
- **Đừng gửi file hay đổi avatar:** cần Cloudinary, stack demo không có.
- **Đừng quay task ở cửa sổ B:** bảng task chưa cập nhật realtime.

Dọn stack và toàn bộ dữ liệu demo:

```powershell
docker compose -f docker-compose.yml -f docker-compose.demo.yml down -v
```
