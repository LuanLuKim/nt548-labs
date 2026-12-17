# NT548 — Lab 03: Microservices và giám sát trên Kubernetes

## Tổng quan Lab 03

Bài Lab 03 xây dựng hệ thống giám sát cho ứng dụng microservices trên Kubernetes bằng Prometheus, Grafana và Alertmanager. Ứng dụng gồm ba dịch vụ Node.js: frontend hiển thị đơn hàng, catalog cung cấp sản phẩm và metrics HTTP, orders cung cấp dữ liệu đơn hàng. Cả ba chạy trong namespace `lab03`; hệ thống giám sát chạy trong namespace `monitoring`.

### Sơ đồ kiến trúc (Architecture)

```text
Trình duyệt → port-forward → Frontend ─┬→ Catalog (/products)
                                      └→ Orders (/orders)

Prometheus ── scrape qua ServiceMonitor ──→ Catalog (/metrics)
Grafana ── truy vấn ──→ Prometheus
Prometheus ── gửi cảnh báo ──→ Alertmanager ──→ Slack / Gmail

Trình duyệt ── HTTPS ──→ Cilium Ingress ──→ Grafana / Prometheus / Alertmanager
```

## Cấu trúc mã nguồn

| File / thư mục | Vai trò |
|---|---|
| [`frontend.js`](frontend.js), [`catalog.js`](catalog.js), [`orders.js`](orders.js), [`Dockerfile`](Dockerfile) | Mã ứng dụng và image dùng chung cho ba Deployment. |
| [`frontend.yaml`](frontend.yaml), [`catalog.yaml`](catalog.yaml), [`orders.yaml`](orders.yaml) | Deployment và Service trong namespace `lab03`. |
| [`kind-config.yaml`](kind-config.yaml), [`cilium-values.yaml`](cilium-values.yaml) | Cấu hình cluster kind và Cilium. |
| [`values.yaml`](values.yaml), [`service-monitor.yaml`](service-monitor.yaml), [`prometheus-rules.yaml`](prometheus-rules.yaml) | Cấu hình bộ giám sát, thu thập metrics và đánh giá cảnh báo. |
| [`dashboards/`](dashboards/) | Hai dashboard Grafana (Kubernetes và Catalog) và cấu hình Kustomize để nạp qua ConfigMap. |
| [`monitoring-ingress.yaml`](monitoring-ingress.yaml) | Ingress và chứng chỉ self-signed cho ba giao diện giám sát. |
| [`alertmanager-config.example.yaml`](alertmanager-config.example.yaml), [`alertmanager-secret.example.yaml`](alertmanager-secret.example.yaml) | Cấu hình và Secret mẫu cho thông báo Slack/Gmail. |

## 1. Chuẩn bị môi trường

Chạy Docker Desktop ở chế độ Linux containers trên Windows. Cài Git, kind, kubectl và Helm, rồi mở PowerShell để kiểm tra:

```powershell
git --version
docker version
kind version
kubectl version --client
helm version
```

Docker phải hiển thị cả Client và Server. Từ thư mục gốc repo:

```powershell
cd lab03
```

Nếu chưa tải repo, dùng `git clone https://github.com/LuanLuKim/nt548-labs.git` rồi chạy `cd nt548-labs/lab03`.

| Thành phần | Phiên bản cấu hình |
|---|---|
| Kubernetes (kind) | 1.36.4 |
| Cilium | 1.20.5 |
| kube-prometheus-stack | 96.2.1 |
| cert-manager | v1.21.3 |

## 2. Tạo cluster và triển khai ứng dụng

Tạo cluster kind, cài Cilium làm CNI, build image và triển khai ba dịch vụ:

```powershell
kind create cluster --name nt548 --config kind-config.yaml
helm upgrade --install cilium oci://quay.io/cilium/charts/cilium --version 1.20.5 --kube-context kind-nt548 -n kube-system -f cilium-values.yaml
kubectl --context kind-nt548 -n kube-system rollout status ds/cilium --timeout=5m
kubectl --context kind-nt548 wait --for=condition=Ready node/nt548-control-plane --timeout=3m
docker build -t lab03-microservices:local .
kind load docker-image lab03-microservices:local --name nt548
kubectl --context kind-nt548 apply -f catalog.yaml -f orders.yaml -f frontend.yaml
kubectl --context kind-nt548 -n lab03 rollout status deployment/catalog --timeout=3m
kubectl --context kind-nt548 -n lab03 rollout status deployment/orders --timeout=3m
kubectl --context kind-nt548 -n lab03 rollout status deployment/frontend --timeout=3m
kubectl --context kind-nt548 -n lab03 get deploy,pods,svc
```

Mở một cửa sổ PowerShell riêng để chạy port-forward:

```powershell
kubectl --context kind-nt548 -n lab03 port-forward svc/frontend 18002:8000
```

**Kết quả kỳ vọng:** Cả ba Deployment đạt 1/1 Ready. Mở [trang frontend](http://localhost:18002/) và kiểm tra dòng **Order 101: 2 × Keyboard (pending)**. Giữ cửa sổ port-forward chạy nếu muốn tiếp tục tạo lưu lượng từ frontend; dùng cửa sổ PowerShell khác cho các bước kế tiếp.

## 3. Cài hệ thống giám sát và nạp dashboard

Chart kube-prometheus-stack **96.2.1** triển khai cả Prometheus, Grafana, Alertmanager, Node Exporter và kube-state-metrics.

```powershell
helm repo add prometheus-community https://prometheus-community.github.io/helm-charts
helm repo update
helm upgrade --install monitoring prometheus-community/kube-prometheus-stack --version 96.2.1 --kube-context kind-nt548 -n monitoring --create-namespace -f values.yaml --wait --timeout 10m
kubectl --context kind-nt548 apply -f service-monitor.yaml -f prometheus-rules.yaml
kubectl --context kind-nt548 apply -k dashboards
helm --kube-context kind-nt548 -n monitoring list
kubectl --context kind-nt548 -n monitoring get pods
```

Lệnh `apply -k dashboards` dùng Kustomize có sẵn trong `kubectl`, chạy giống nhau trên Windows, Linux và macOS. Kustomize đọc trực tiếp hai file JSON và cập nhật ConfigMap `lab03-grafana-dashboards` trong namespace `monitoring`.

**Kết quả kỳ vọng:** Helm hiển thị release `monitoring` ở trạng thái `deployed`; các Pod Prometheus, Alertmanager, Grafana, Prometheus Operator, Node Exporter và kube-state-metrics đều chạy.

## 4. Truy cập ba giao diện qua HTTPS

```powershell
helm upgrade --install cert-manager oci://quay.io/jetstack/charts/cert-manager --version v1.21.3 --kube-context kind-nt548 -n cert-manager --create-namespace --set crds.enabled=true --wait --timeout 5m
kubectl --context kind-nt548 -n cert-manager rollout status deployment/cert-manager-webhook --timeout=3m
kubectl --context kind-nt548 apply -f monitoring-ingress.yaml
kubectl --context kind-nt548 -n monitoring wait --for=condition=Ready certificate --all --timeout=3m
kubectl --context kind-nt548 -n monitoring get ingress,certificate
```

| Giao diện | Địa chỉ HTTPS |
|---|---|
| Grafana | [grafana.lab03.localhost:18443](https://grafana.lab03.localhost:18443) |
| Prometheus | [prometheus.lab03.localhost:18443](https://prometheus.lab03.localhost:18443) |
| Alertmanager | [alertmanager.lab03.localhost:18443](https://alertmanager.lab03.localhost:18443) |

Ingress dùng class cilium. Cổng 18443 của máy ánh xạ tới cổng HTTPS 8443 trên node kind. ClusterIssuer cấp chứng chỉ self-signed cho từng tên. Nếu cần chỉ định địa chỉ loopback khi kiểm tra cục bộ, dùng:

```powershell
curl.exe --noproxy "*" --resolve "grafana.lab03.localhost:18443:127.0.0.1" -k https://grafana.lab03.localhost:18443/api/health
curl.exe --noproxy "*" --resolve "prometheus.lab03.localhost:18443:127.0.0.1" -k https://prometheus.lab03.localhost:18443/-/ready
curl.exe --noproxy "*" --resolve "alertmanager.lab03.localhost:18443:127.0.0.1" -k https://alertmanager.lab03.localhost:18443/-/ready
```

**Kết quả kỳ vọng:** Ba Certificate đều `Ready`, các endpoint phản hồi thành công qua HTTPS. Vì chứng chỉ self-signed, lệnh kiểm tra cục bộ dùng `-k`.

## 5. Kiểm tra metrics và dashboard

Trong Prometheus, mở **Status → Target health** và lọc theo `catalog`. Hoặc vào **Query** và nhập:

```promql
up{namespace="lab03",service="catalog"}
```

Kết quả kỳ vọng là `1`, target `UP` và đường dẫn scrape `/metrics`. ServiceMonitor chọn Service `catalog` qua nhãn `app=catalog` và cổng được đặt tên `http`. Làm mới trang frontend vài lần để tạo request 200, sau đó kiểm tra các metrics `http_requests_total` (theo mã trạng thái) và `http_request_duration_seconds_bucket`.

### Kiểm tra Grafana

Grafana dùng tài khoản admin. Đọc mật khẩu ngay trên máy khi cần:

```powershell
$encoded = kubectl --context kind-nt548 -n monitoring get secret monitoring-grafana -o jsonpath='{.data.admin-password}'
[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($encoded))
```

Mở mục **Dashboards** để tìm hai dashboard tự xây:

| Dashboard | Các panel |
|---|---|
| NT548 · Kubernetes | CPU, RAM, số lượng Pod, trạng thái Pod. Chọn namespace `lab03`. |
| NT548 · Catalog | Request rate, HTTP 5xx (%), độ trễ p95, số replica sẵn sàng. |

Hai file JSON được nạp vào Grafana qua ConfigMap `lab03-grafana-dashboards` có nhãn `grafana_dashboard=1`.

```powershell
kubectl --context kind-nt548 -n monitoring get configmap lab03-grafana-dashboards
```

**Kết quả kỳ vọng:** Cả hai dashboard có đủ bốn panel và dữ liệu. Tải lại frontend để sinh lưu lượng nếu cần.

## 6. Cấu hình và thử cảnh báo

Ba rule được định nghĩa trong [`prometheus-rules.yaml`](prometheus-rules.yaml), trong tài nguyên PrometheusRule `lab03-alerts` có nhãn `release: monitoring` để Prometheus chọn.

| Rule | Mức độ | Điều kiện |
|---|---|---|
| `Lab03CatalogDown` | critical | Prometheus không scrape được Catalog hoặc không thấy target trong 45 giây. |
| `Lab03CatalogHigh5xx` | warning | Tỷ lệ HTTP 5xx tính trên cửa sổ 1 phút vượt 20% liên tục trong 30 giây. |
| `Lab03NodeHighCPU` | warning | CPU của node tính trên cửa sổ 5 phút vượt 90% liên tục trong 2 phút. |

### Cấu hình Slack và Gmail

Sao chép hai file mẫu sang file local rồi điền thông tin. Cả hai file local đã được Git bỏ qua.

```powershell
Copy-Item alertmanager-secret.example.yaml alertmanager-secret.local.yaml
Copy-Item alertmanager-config.example.yaml alertmanager-config.local.yaml
notepad alertmanager-secret.local.yaml
notepad alertmanager-config.local.yaml
```

Trong file Secret, điền webhook Slack và Gmail App Password ở stringData. Trong file AlertmanagerConfig, điền tên kênh và các địa chỉ gửi, nhận. Giữ nguyên tên Secret và hai key để Alertmanager tham chiếu đúng.

Nếu cluster mới chưa có Secret, chạy lệnh create dưới đây. Nếu Secret đã tồn tại, dùng lệnh replace với cùng file và tên Secret.

```powershell
kubectl --context kind-nt548 create -f alertmanager-secret.local.yaml
# Dùng lệnh này khi Secret đã tồn tại
# kubectl --context kind-nt548 replace -f alertmanager-secret.local.yaml
kubectl --context kind-nt548 apply -f alertmanager-config.local.yaml
```

Cấu hình gồm receiver `slack-and-email` và Secret `lab03-alert-credentials`. Mở **Status** trong Alertmanager để kiểm tra receiver đã được nạp trước khi thử gửi thông báo.

### Kiểm thử cảnh báo

Để thử `Lab03CatalogHigh5xx`, tạo phản hồi 503 trên Catalog của lab trong khoảng 75 giây:

```powershell
@'
(async () => {
  const end = Date.now() + 75000;
  while (Date.now() < end) {
    const response = await fetch("http://catalog:8001/products?fail=1");
    if (response.status !== 503) throw new Error("Expected HTTP 503");
    await new Promise(resolve => setTimeout(resolve, 500));
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
'@ | kubectl --context kind-nt548 -n lab03 exec -i deployment/frontend -- node
```

Trong lúc tạo lỗi, mở Alerts ở Prometheus và Alertmanager rồi kiểm tra Lab03CatalogHigh5xx chuyển sang Firing.

**Kết quả kỳ vọng:** Rule chuyển sang `Firing`, Slack và Gmail nhận thông báo FIRING. Sau khi kết thúc tạo lỗi, rule trở về trạng thái bình thường và cả hai kênh nhận RESOLVED.

## 7. Kiểm tra kết quả và lưu minh chứng

| Nội dung | Kết quả kỳ vọng | Ảnh hoặc log cần lưu |
|---|---|---|
| Triển khai ứng dụng | Các Deployment và Pod `frontend`, `catalog`, `orders` đều `Ready`; trang frontend hiển thị **Order 101: 2 × Keyboard (pending)**. | Output `kubectl --context kind-nt548 -n lab03 get deploy,pods,svc` và ảnh trang frontend. |
| Helm và hệ thống giám sát | Release `monitoring` đã deployed, các Pod giám sát Running. | Output `helm list` và `kubectl get pods -n monitoring`. |
| Thu thập metrics | Target Catalog là `UP`; truy vấn `up{namespace="lab03",service="catalog"}` trả về `1`. | Trang Targets và kết quả truy vấn trong Prometheus. |
| Dashboard Grafana | Dashboard Kubernetes có dữ liệu với namespace `lab03`; dashboard Catalog có request rate và độ trễ sau khi tải lại frontend. | Ảnh hai dashboard có số liệu và khoảng thời gian hiển thị. |
| Phát hiện và gửi cảnh báo | `Lab03CatalogHigh5xx` chuyển sang `Firing` trong Prometheus và xuất hiện trong Alertmanager; Slack/Gmail nhận thông báo sau khi cấu hình. | Ảnh hai giao diện trong lúc tạo lỗi; lưu thông báo FIRING và RESOLVED thực nhận ở cả Slack và Gmail. |
| Truy cập qua HTTPS | Ba chứng chỉ ở trạng thái `Ready`; Grafana, Prometheus và Alertmanager phản hồi qua đúng hostname. | Output `kubectl --context kind-nt548 -n monitoring get ingress,certificate` và kết quả ba lệnh kiểm tra HTTPS. `-k` bỏ qua xác thực chứng chỉ self-signed khi kiểm tra cục bộ. |

Lưu minh chứng trong báo cáo hoặc thư mục `evidence/` được Git bỏ qua.

## 8. Thu hồi tài nguyên

Dừng port-forward bằng `Ctrl+C`. Sau khi lưu minh chứng, nếu cluster `nt548` được tạo riêng cho Lab 03, có thể xóa toàn bộ cluster và dữ liệu giám sát bên trong:

```powershell
kind delete cluster --name nt548
kind get clusters
```

Kỳ vọng: danh sách không còn `nt548`.

## Bảo mật

- Lưu token Slack và Gmail App Password trong Kubernetes Secret. Hai manifest `*.local.yaml` đã nằm trong `.gitignore`; chỉ commit các file `*.example.yaml`.
- Không ghi trực tiếp token/mật khẩu trong `values.yaml` hoặc README.
- Che thông tin xác thực và địa chỉ email cá nhân trước khi chia sẻ hình minh chứng. Các cổng truy cập từ máy host giới hạn tại loopback.
