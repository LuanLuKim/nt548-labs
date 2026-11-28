# NT548 — Bài thực hành 02, Câu 3

`GitHub → Jenkins → Node.js test/LCOV → SonarQube Quality Gate → Docker → Minikube → Smoke Test`

`catalog` phục vụ `GET /products`; `orders` gọi `catalog` qua Kubernetes Service và trả kết quả từ `GET /orders/demo`. Hai dịch vụ có `/health` làm readiness probe. Không dùng AWS hay Docker Hub để lưu image ứng dụng.

## 1. Chuẩn bị trên Ubuntu 24.04 (WSL2)

- Cài Docker Desktop trên Windows với WSL2 backend. Trong **Settings → Resources → WSL Integration**, bật Ubuntu 24.04. Không cài thêm Docker Engine trong Ubuntu và không bật `systemd` nếu WSL của bạn đang có vấn đề khi khởi động.
- Trong Ubuntu, cài Git, curl, Java 21 và Node.js 22 LTS (dùng bản Linux từ trang Node.js). Cài [Minikube](https://minikube.sigs.k8s.io/docs/start/) theo hướng dẫn Linux. Không cần cài `kubectl` riêng vì pipeline dùng `minikube kubectl`.
- Đảm bảo các công cụ nằm trong `PATH` của terminal Ubuntu dùng để khởi chạy Jenkins. Tránh dùng `node.exe` của Windows từ Ubuntu.

```bash
git --version
java -version
node --version
docker version
minikube version
```

`docker version` phải hiện cả client và server. Nếu cần cài Java 21 và Git trên Ubuntu:

```bash
sudo apt update
sudo apt install openjdk-21-jre-headless git curl
```

## 2. Chạy test rồi khởi động các dịch vụ

Từ thư mục gốc repo:

```bash
cd lab02/microservices
node --test
node --test --experimental-test-coverage \
  --test-reporter=spec --test-reporter=lcov \
  --test-reporter-destination=stdout --test-reporter-destination=lcov.info
```

Các bài test kiểm tra API, kết nối thật giữa `orders` và `catalog` và trường hợp upstream bị lỗi. Không cần `npm install` vì ứng dụng chỉ dùng thư viện chuẩn của Node.js.

Khởi động Kubernetes và SonarQube:

```bash
minikube start -p nt548 --driver=docker --cpus=2 --memory=2200
minikube -p nt548 kubectl -- get nodes
docker run -d --name nt548-sonar \
  -p 127.0.0.1:9000:9000 \
  --mount source=nt548-sonar-data,target=/opt/sonarqube/data \
  --mount source=nt548-sonar-extensions,target=/opt/sonarqube/extensions \
  sonarqube:community
curl -fsS http://localhost:9000/api/system/status
```

Đợi node `Ready` và SonarQube báo `UP`; dùng `docker logs nt548-sonar` để xem tiến trình khởi động. Nếu container đã tồn tại thì dùng `docker start nt548-sonar`. Nếu log báo yêu cầu Elasticsearch như `vm.max_map_count`, cấu hình Docker Desktop theo [yêu cầu máy chủ của SonarQube](https://docs.sonarsource.com/sonarqube-community-build/server-installation/pre-installation/linux). Không sửa `systemd` của Ubuntu để chạy container.

Tải **Jenkins LTS WAR** từ [jenkins.io/download](https://www.jenkins.io/download/). Chạy trong một terminal Ubuntu riêng dưới cùng user đã chạy Minikube:

```bash
JENKINS_HOME="$HOME/.jenkins-nt548" java -Xmx768m \
  -jar "$HOME/jenkins.war" --httpListenAddress=127.0.0.1 --httpPort=8080
```

Nếu WAR lưu ở đường dẫn khác, đổi đường dẫn tương ứng. Mở `http://localhost:8080` để unlock Jenkins, cài nhóm plugin đề xuất và plugin **SonarQube Scanner for Jenkins**. Không cần chạy Jenkins như service hệ thống.

## 3. Kết nối SonarQube và GitHub

1. Vào `http://localhost:9000`, đổi mật khẩu quản trị mặc định, tạo project local với key `nt548-microservices` và sinh token phân tích project.
2. Trong Jenkins, thêm token bằng **Credentials → Secret text**. Vào **Manage Jenkins → System → SonarQube servers**, tạo server tên `SonarQube`, URL `http://localhost:9000`, chọn credential vừa tạo.
3. Trong **Manage Jenkins → Tools → SonarQube Scanner installations**, thêm scanner tên `SonarScanner` và chọn cài tự động. Jenkinsfile dùng đúng hai tên này.
4. Commit và push thư mục bài lab lên một nhánh GitHub của nhóm. Tạo job Jenkins loại **Pipeline**, chọn **Pipeline script from SCM → Git**, nhập URL và nhánh chứa bài (nếu private thì thêm credential truy cập GitHub vào Jenkins). Đặt **Script Path** là `lab02/microservices/Jenkinsfile`.
5. Chọn **Build Now** cho lần đầu. Scanner tự đợi Quality Gate: nếu gate không đạt hoặc quá thời gian, Jenkins dừng trước bước build image. Không cần cấu hình webhook SonarQube.

Jenkins tự poll SCM theo `H/5 * * * *` sau khi job đã chạy và áp dụng cấu hình Jenkinsfile. Push thêm một commit để kiểm tra build tự chạy mà không bấm **Build Now**. Khi đổi dữ liệu mẫu, nhớ cập nhật dữ liệu kỳ vọng trong test nếu cần.

## 4. Kiểm tra và lưu minh chứng

```bash
minikube -p nt548 kubectl -- -n nt548-demo get deploy,po,svc
minikube -p nt548 kubectl -- -n nt548-demo port-forward svc/orders 8081:3000
```

Giữ terminal port-forward đang chạy và mở terminal Ubuntu khác:

```bash
curl -fsS http://localhost:8081/orders/demo
```

API trả `orderId: "demo"`, sản phẩm từ `catalog` và `quantity: 1`. Trong pipeline, image được gắn tag theo Git commit, nạp trực tiếp vào Minikube và dùng `imagePullPolicy: Never`. Smoke test chạy từ trong cluster, không phụ thuộc port-forward.

Chụp Jenkins build (các stage thành công và commit tương ứng), log Test/Smoke Test, SonarQube Quality Gate, Kubernetes Deployments/Pods `Ready`, và build thứ hai được kích hoạt do thay đổi SCM. Không chụp token hay mật khẩu. Sau khi demo, có thể dùng `minikube stop -p nt548`, `docker stop nt548-sonar` và Ctrl+C ở terminal Jenkins để giải phóng RAM mà giữ dữ liệu.